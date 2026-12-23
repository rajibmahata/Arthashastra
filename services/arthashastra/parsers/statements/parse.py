"""Bank statement tables (PDF, Excel, web page, text) to lines. Columns are found by their
header words, and a PDF or text without a table by where its words stand (``layout``).

A statement is read exactly or not at all: a line with money that cannot be read, or balances
that do not follow from the amounts, refuse the whole file. Money is never a float.
"""

from __future__ import annotations

import io
import re
import time
import zlib
from base64 import a85decode
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace
from datetime import date, datetime
from decimal import Decimal
from functools import lru_cache
from statistics import median
from typing import Any

import pdfplumber
import pikepdf

from arthashastra.parsers.files import Document, FileError
from arthashastra.parsers.statements.columns import columns_of
from arthashastra.parsers.statements.layout import Layout, Page, Word, layout_rows, text_page
from arthashastra.parsers.tables import (
    DELIMITERS,
    MAX_ROWS,
    TableError,
    delimited,
    plain_text,
    tables,
)

MAX_PAGES = 500
MAX_NARRATION = 500
MAX_PDF_SECONDS = 60
# Decoded size of the streams of a PDF. A page of a statement is far below the first.
MAX_STREAM_BYTES = 4_000_000
MAX_DECODED_BYTES = 60_000_000
_DATE_FORMATS = (
    "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%d/%m/%y", "%d-%m-%y", "%d-%b-%Y", "%d-%b-%y",
    "%d %b %Y", "%d %b %y", "%Y-%m-%d", "%d %B %Y", "%d-%B-%Y", "%b %d %Y", "%B %d %Y",
    "%Y/%m/%d", "%d/%b/%Y", "%d/%b/%y", "%d%b%Y", "%d%b%y",
)  # fmt: skip
_MONEY = re.compile(r"(-?)(\d+)(?:\.(\d{1,2}))?")
# A total or balance row, named at the start of its first words.
_FOOTER = re.compile(
    r"(?:(?:grand|page|sub|transaction)\s*)?totals?\b|(?:opening|closing)\s+balance\b|"
    r"(?:balance\s+)?[bc]/f\b",
    re.IGNORECASE,
)
HEADER_ROWS = 500  # a header stands somewhere above this row
_DIRECTIONS = {"dr": "debit", "debit": "debit", "d": "debit",
               "cr": "credit", "credit": "credit", "c": "credit",
               "withdrawal": "debit", "expense": "debit", "paid": "debit", "sent": "debit",
               "debited": "debit", "purchase": "debit", "spent": "debit",
               "deposit": "credit", "income": "credit", "received": "credit",
               "credited": "credit", "refund": "credit"}  # fmt: skip
_NARRATION_REF = re.compile(r"(?<!\d)(\d{12})(?!\d)")
_REF = re.compile(r"[A-Z]{0,8}\d{6,}[A-Z0-9]*", re.IGNORECASE)

Row = Sequence[object]


@dataclass(frozen=True)
class StatementLine:
    date: date
    narration: str
    amount_paise: int
    direction: str
    balance_paise: int | None
    ref_no: str | None
    category: str | None = None  # the owner's own word for it, in a payment list


class StatementError(Exception):
    """``code``: no-table, scanned-pdf, no-lines, unreadable-line, no-direction,
    balance-mismatch, too-many-lines or no-section. The message never quotes the file."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def _text(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return " ".join(str(value).split())


def _money(value: object) -> tuple[int, str | None] | None:
    """(paise, 'debit' or 'credit' if a Dr or Cr mark says so); None for an empty cell."""
    mark = None
    if isinstance(value, bool):
        raise StatementError("unreadable-line")
    if isinstance(value, int | float):
        exact = Decimal(str(value))
        rounded = exact.quantize(Decimal("0.01"))
        if abs(exact - rounded) > Decimal("0.000001"):
            raise StatementError("unreadable-line")
        return int(rounded * 100), None
    # Spaces inside stay: two amounts in one cell must never read as one.
    text = re.sub(r"(?i)\b(?:rs|inr)\b\.?|₹|,", "", _text(value)).strip()
    if text[-2:].lower() in ("cr", "dr"):
        mark = "credit" if text[-2:].lower() == "cr" else "debit"
        text = text[:-2].rstrip("(. ")
    if text in ("", "-", "--"):
        return None
    # "(250.00)" and "250.00-" are minus, "250/-" is a way to write 250, "+250.00" is plus.
    text = re.sub(r"^\((\d[\d.]*)\)$|^(\d[\d.]*)-$", r"-\1\2", text.removesuffix("/-"))
    text = re.sub(r"^\+(?=\d)", "", re.sub(r"(\.\d\d)0+$", r"\1", text))
    match = _MONEY.fullmatch(text)
    if match is None:
        raise StatementError("unreadable-line")
    paise = int(match[2]) * 100 + int((match[3] or "").ljust(2, "0"))
    return -paise if match[1] else paise, mark


def _date(value: object) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    return _date_text(_text(value))


@lru_cache(maxsize=4096)
def _date_text(text: str) -> date | None:
    if len(text) > 200 or not re.match(r"\W*(?:\d{1,4}|[A-Za-z]{3,9}\W+\d)", text):
        return None
    words = re.sub(r"(?<=\d)(?:st|nd|rd|th)\b", "", text.replace(",", " ")).split()
    if not words:
        return None
    first = re.sub(r"(?<=\d)T(?=\d\d:).*$", "", words[0])  # 2026-12-01T10:00:00
    for candidate in (" ".join(words[:3]), first):
        for pattern in _DATE_FORMATS:
            try:
                return datetime.strptime(candidate, pattern).date()
            except ValueError:
                continue
    return None


def _check_size(rows: int) -> None:
    if rows > MAX_ROWS:
        raise StatementError("too-many-lines")


def _inflated(stream: pikepdf.Stream) -> int:
    """Decoded size of a stream, never decoding more than the limit."""
    filters: object = stream.get("/Filter", [])
    names = [str(f) for f in filters] if isinstance(filters, pikepdf.Array) else [str(filters)]
    data = stream.read_raw_bytes()
    for name in names:
        if name == "/ASCII85Decode":
            data = a85decode(data.strip().removesuffix(b"~>"))
        elif name == "/FlateDecode":
            data = zlib.decompressobj().decompress(data, MAX_STREAM_BYTES + 1)
        elif name == "/LZWDecode" or name == "/RunLengthDecode":
            raise FileError("unsupported-file")
        # images keep their own format: the text reader does not decode them
    return len(data)


def _check_streams(data: bytes) -> None:
    """Refuses a small PDF that unpacks into something huge, before it is read."""
    total = 0
    with pikepdf.open(io.BytesIO(data)) as pdf:
        for item in pdf.objects:
            if isinstance(item, pikepdf.Stream) and item.get("/Subtype") != "/Image":
                size = _inflated(item)
                total += size
                if size > MAX_STREAM_BYTES or total > MAX_DECODED_BYTES:
                    raise FileError("file-too-large")


def _merged(cells: Sequence[object]) -> bool:
    """Some banks (HDFC) draw a whole page of transactions as one table row, so each cell holds
    many lines: a date column with two or more dates is such a row."""
    return any(
        sum(_date(part) is not None for part in str(cell or "").split("\n")) >= 2 for cell in cells
    )


def _split_merged(
    boxes: Sequence[tuple[float, float, float, float] | None], words: list[dict[str, Any]]
) -> list[list[object]]:
    """One row per date line, from the position of the words inside the merged row. A line
    belongs to the transaction whose date line is above it, so a wrapped narration stays whole."""
    present = [b for b in boxes if b is not None]
    top, bottom = min(b[1] for b in present), max(b[3] for b in present)
    inside = [w for w in words if top - 1 <= w["top"] < bottom + 1]

    def column(word: dict[str, Any]) -> int | None:
        middle = (word["x0"] + word["x1"]) / 2
        for index, box in enumerate(boxes):
            if box is not None and box[0] <= middle < box[2]:
                return index
        return None

    date_column = next(
        (
            i
            for i in range(len(boxes))
            if sum(_date(w["text"]) is not None for w in inside if column(w) == i) >= 2
        ),
        None,
    )
    if date_column is None:
        raise StatementError("unreadable-line")
    starts = sorted(
        w["top"] for w in inside if column(w) == date_column and _date(w["text"]) is not None
    )
    bands: list[list[list[dict[str, Any]]]] = [[[] for _ in boxes] for _ in starts]
    for word in inside:
        index = column(word)
        if index is None:
            continue
        owner = max((k for k, start in enumerate(starts) if start <= word["top"] + 2), default=0)
        bands[owner][index].append(word)
    out: list[list[object]] = []
    for band in bands:
        out.append(
            [
                " ".join(w["text"] for w in sorted(cell, key=lambda w: (round(w["top"]), w["x0"])))
                for cell in band
            ]
        )
    return out


def _pdf_page(words: list[dict[str, Any]]) -> Page:
    height = median(w["bottom"] - w["top"] for w in words) if words else 1.0
    placed = [Word(w["text"], w["x0"], w["x1"], w["top"]) for w in words]
    return Page(placed, height * 0.7, height)


def _pages(data: bytes) -> tuple[list[list[object]], list[Page]]:
    """The rows of the drawn tables, and every page as words for a statement without tables."""
    rows: list[list[object]] = []
    pages: list[Page] = []
    started = time.monotonic()
    try:
        _check_streams(data)
        with pdfplumber.open(io.BytesIO(data)) as pdf:
            if len(pdf.pages) > MAX_PAGES:
                raise StatementError("too-many-lines")
            for page in pdf.pages:
                words: list[dict[str, Any]] = page.extract_words()
                pages.append(_pdf_page(words))
                for table in page.find_tables():
                    for geometry, cells in zip(table.rows, table.extract(), strict=False):
                        if _merged(cells):
                            rows.extend(_split_merged(geometry.cells, words))
                        else:
                            rows.append(list(cells))
                page.flush_cache()  # keeps memory flat over long statements
                _check_size(len(rows))
                if time.monotonic() - started > MAX_PDF_SECONDS:
                    raise StatementError("too-many-lines")
    except (StatementError, FileError):
        raise
    except Exception:
        raise StatementError("no-table") from None
    if not any(page.words for page in pages):
        raise StatementError("scanned-pdf")  # pictures of pages: nothing can be read exactly
    return rows, pages


def _direction(kind: str, mark: str | None, card: bool) -> str:
    """From the Dr or Cr mark of the amount and the type column; they must not disagree.
    A card amount with neither is a purchase."""
    stated = _DIRECTIONS.get(kind.lower().rstrip("."))
    if stated and mark and stated != mark:
        raise StatementError("no-direction")
    direction = stated or mark or ("debit" if card and not kind else None)
    if direction is None:
        raise StatementError("no-direction")
    return direction


def _reference(narration: str) -> str:
    """The 12 digit number of a UPI or IMPS narration. A number before an @ is part of a UPI
    ID (often a phone number), and the reference comes after those."""
    if not re.search("UPI|IMPS", narration, re.IGNORECASE):
        return ""
    found = [
        m[1] for m in _NARRATION_REF.finditer(narration) if not narration.startswith("@", m.end())
    ]
    return found[-1].lstrip("0") if found else ""


def _line(
    row: Row, columns: dict[str, int], day: date, card: bool, signed_file: bool
) -> StatementLine | None:
    """``signed_file``: the amount column of this file uses minus signs for one side."""

    def cell(field: str) -> object:
        index = columns.get(field)
        return row[index] if index is not None and index < len(row) else None

    if {"debit", "credit"} <= columns.keys():
        debit, credit = _money(cell("debit")), _money(cell("credit"))
        out, into = (debit[0] if debit else 0), (credit[0] if credit else 0)
        if out < 0 and not into and _balance_of(cell("balance")) is not None:
            out = -out  # "-250.00" under Debit; the running balance proves it
        if (out and into) or out < 0 or into < 0:
            raise StatementError("unreadable-line")
        if not (out or into):
            return None  # opening balance and the like
        amount, direction = (out, "debit") if out else (into, "credit")
    else:
        money = _money(cell("amount"))
        if money is None or money[0] == 0:
            return None
        amount, mark = money
        kind = _text(cell("type"))
        if signed_file and mark is None and kind.lower().rstrip(".") not in _DIRECTIONS:
            # A bank writes money out with a minus; a card writes a payment or refund with one.
            direction = "credit" if (amount < 0) == card else "debit"
            amount = abs(amount)
        else:
            direction = _direction(kind, mark, card)
            if amount < 0 and direction == "credit":
                raise StatementError("no-direction")
            amount = abs(amount)  # "-250.00 Dr" says the same thing twice
    narration = _text(cell("narration"))[:MAX_NARRATION]
    ref = _text(cell("ref")).lstrip("0")
    if len(ref) > 35 or not _REF.fullmatch(ref):
        ref = _reference(narration)
    category = _text(cell("category"))[:60]
    return StatementLine(
        day,
        narration or category,
        amount,
        direction,
        _balance_of(cell("balance")),
        ref or None,
        category or None,
    )


def _balance_of(cell: object) -> int | None:
    balance = _money(cell)
    if balance is None:
        return None
    return -balance[0] if balance[1] == "debit" else balance[0]


def _uses_signs(rows: Iterable[Row]) -> bool:
    """Whether some amount in a single amount column has a minus sign and no Dr or Cr mark."""
    columns: dict[str, int] | None = None
    for row in rows:
        columns = columns_of(row) or columns
        if columns is None or "amount" not in columns or "debit" in columns:
            continue
        index = columns["amount"]
        try:
            money = _money(row[index]) if index < len(row) else None
        except StatementError:
            continue
        if money and money[0] < 0 and money[1] is None:
            return True
    return False


def _has_money(row: Row, columns: dict[str, int]) -> bool:
    for field in ("debit", "credit", "amount"):
        index = columns.get(field)
        if index is not None and index < len(row):
            try:
                money = _money(row[index])
            except StatementError:
                continue  # words in a money column of a line without a date: a note
            if money and money[0]:
                return True
    return False


def _continues(before: StatementLine, line: StatementLine) -> bool:
    """Whether ``line`` can follow ``before`` in one account (either order), or cannot be told."""
    if before.balance_paise is None or line.balance_paise is None:
        return True
    return _follows(line.balance_paise, before.balance_paise, line) or _follows(
        before.balance_paise, line.balance_paise, before
    )


def _sections(rows: Sequence[Row], card: bool) -> list[list[StatementLine]]:
    """The lines of each account in the file. A header that comes again starts a new account
    only when the first line under it does not follow from the last line above it (a next page
    does)."""
    signed_file = _uses_signs(rows)
    columns: dict[str, int] | None = None
    sections: list[list[StatementLine]] = [[]]
    fresh = False  # a header was just seen: the next line may start another account
    stray: StatementError | None = None  # money without a date: an error only if payments follow it
    for row in rows:
        header = columns_of(row)
        if header:
            columns = header
            fresh = bool(sections[-1])
            continue
        if columns is None or len(row) <= max(columns["date"], columns["narration"]):
            continue
        lines = sections[-1]
        day = _date(row[columns["date"]])
        if day is not None:
            line = _line(row, columns, day, card, signed_file)
            if line is not None:
                if stray is not None:
                    raise stray
                if fresh and lines and not _continues(lines[-1], line):
                    sections.append([])
                    lines = sections[-1]
                fresh = False
                lines.append(line)
            continue
        words = [_text(row[columns["narration"]]), next((_text(c) for c in row if _text(c)), "")]
        footer = any(_FOOTER.match(w) for w in words)
        if _has_money(row, columns):
            if not footer:
                # Words in the text column: a payment that lost its date, refused at once.
                # Only numbers there (counts and totals under the table) is a summary row,
                # harmless after the last payment.
                if re.search(r"[A-Za-z]", words[0]):
                    raise StatementError("unreadable-line")
                stray = stray or StatementError("unreadable-line")
            continue
        filled = [i for i, c in enumerate(row) if _text(c)]
        if lines and filled == [columns["narration"]] and not footer:
            # a narration that wrapped onto its own row
            joined = f"{lines[-1].narration} {_text(row[filled[0]])}"
            lines[-1] = replace(lines[-1], narration=joined)
    if columns is None:
        raise StatementError("no-table")
    if stray is not None and not any(sections):
        raise stray  # nothing was read, so the odd row is the reason
    return [x for x in sections if x]


def _is_amount(value: object) -> bool:
    try:
        return _money(value) is not None
    except StatementError:
        return False


def _unlabelled_headers(rows: list[Row]) -> list[Row]:
    """Header rows to try for a table whose column names are not text (some PDFs draw them as
    pictures). The date, the payment text and the money columns come from the data. Which of the
    two amount columns is the debit cannot be seen, so both are offered, debit first."""
    dated = [r for r in rows if any(_date(c) is not None for c in r)]
    if len(dated) < 2:
        return []
    width = max({len(r) for r in dated}, key=lambda w: sum(len(r) == w for r in dated))
    body = [r for r in dated if len(r) == width]
    first = [next(i for i, c in enumerate(r) if _date(c) is not None) for r in body]
    date_col = max(set(first), key=first.count)
    text_col = next(
        (
            i
            for i in range(date_col + 1, width)
            if _date(body[0][i]) is None
            and all(re.search(r"[A-Za-z]{3}", _text(r[i])) for r in body)
        ),
        None,
    )
    if text_col is None:
        return []
    tail = [
        i
        for i in range(text_col + 1, width)
        if all(_is_amount(r[i]) or _text(r[i]) in ("", "-") for r in body)
    ]
    if (
        len(tail) < 3
        or tail[-3:] != list(range(width - 3, width))
        or not all(_is_amount(r[width - 1]) for r in body)
    ):
        return []
    out, into, balance = width - 3, width - 2, width - 1
    ref = text_col + 1 if text_col + 1 < out else None
    candidates: list[Row] = []  # lists of labels
    for debit, credit in ((out, into), (into, out)):
        header: list[object] = [""] * width
        header[date_col], header[text_col] = "Date", "Narration"
        header[debit], header[credit], header[balance] = "Debit", "Credit", "Balance"
        if ref is not None:
            header[ref] = "Ref No"
        candidates.append(header)
    return candidates


def _all_sections(rows_in: Iterable[Row], card: bool) -> list[list[StatementLine]]:
    rows = list(rows_in)
    if any(columns_of(r) for r in rows):
        return _sections(rows, card)
    for header in _unlabelled_headers(rows):
        try:
            found = _sections([header, *rows], card)
        except StatementError:
            continue
        # Without labels the debit column is only believed when the running balance proves it.
        biggest = max(found, key=len)
        if len(biggest) >= 2 and all(x.balance_paise is not None for x in biggest):
            try:
                _check_balances(biggest)
            except StatementError:
                continue
            return found
    raise StatementError("no-table")


def _follows(balance: int, before: int, line: StatementLine) -> bool:
    sign = 1 if line.direction == "credit" else -1
    return balance == before + sign * line.amount_paise


def _check_balances(lines: list[StatementLine]) -> None:
    """With a balance on every line, each must follow from its neighbour, in either order."""
    balances = [x.balance_paise for x in lines if x.balance_paise is not None]
    if len(balances) != len(lines) or len(lines) < 2:
        return
    pairs = range(1, len(lines))
    oldest_first = all(_follows(balances[i], balances[i - 1], lines[i]) for i in pairs)
    newest_first = all(_follows(balances[i - 1], balances[i], lines[i - 1]) for i in pairs)
    if not (oldest_first or newest_first):
        raise StatementError("balance-mismatch")


def same_day_order(lines: list[StatementLine]) -> list[int]:
    """For each line, its position among the lines of its own day, oldest first (0, 1, 2 ...).

    Lines of one day carry no time, so this order decides which balance is the latest. A file is
    oldest first or newest first: the dates say so, or else the running balances do."""
    newest_first = False
    if len(lines) > 1:
        if lines[0].date != lines[-1].date:
            newest_first = lines[0].date > lines[-1].date
        elif all(x.balance_paise is not None for x in lines):
            oldest = all(
                _follows(lines[i].balance_paise or 0, lines[i - 1].balance_paise or 0, lines[i])
                for i in range(1, len(lines))
            )
            newest_first = not oldest
    seen: dict[date, int] = {}
    position = [0] * len(lines)
    for index in reversed(range(len(lines))) if newest_first else range(len(lines)):
        day = lines[index].date
        position[index] = seen.get(day, 0)
        seen[day] = position[index] + 1
    return position


@dataclass(frozen=True)
class Statement:
    """The main account of a file, and how much else it held (other accounts, such as a loan)."""

    lines: list[StatementLine]
    other_sections: int = 0
    other_lines: int = 0


def _layout_sections(layout: Layout | None, card: bool) -> list[list[StatementLine]]:
    """The accounts of a page read by position. Money on a line without a date is let go only
    outside the payments, or when the running balance proves that nothing is missing."""
    if layout is None:
        raise StatementError("no-table")
    sections = _sections(layout.rows, card)
    dated = [i for i, row in enumerate(layout.rows) if any(_date(c) is not None for c in row)]
    between = dated and any(dated[0] < at <= dated[-1] for at in layout.stray)
    if between and not all(_proven(section) for section in sections):
        raise StatementError("unreadable-line")
    return sections


def _proven(lines: list[StatementLine]) -> bool:
    if len(lines) < 2 or any(x.balance_paise is None for x in lines):
        return False
    try:
        _check_balances(lines)
    except StatementError:
        return False
    return True


def _pdf_sections(data: bytes, card: bool) -> list[list[StatementLine]]:
    rows, pages = _pages(data)
    try:
        found = _all_sections(rows, card)
        if found:
            return found
        reason = StatementError("no-lines")
    except StatementError as exc:
        reason = exc
    try:
        placed = _layout_sections(layout_rows(pages, lambda t: _date(t) is not None), card)
    except StatementError as exc:
        # The reason of the reader that got further is the useful one.
        raise (exc if reason.code == "no-table" else reason) from None
    if not placed or (reason.code != "no-table" and not all(_proven(x) for x in placed)):
        raise reason  # a table was there but unclear: only a proven reading may replace it
    return placed


def _text_sections(data: bytes, card: bool) -> list[list[StatementLine]]:
    text = plain_text(data)
    for delimiter in DELIMITERS:
        rows = delimited(text, delimiter)
        if any(columns_of(row) for row in rows[:HEADER_ROWS]):
            return _all_sections(rows, card)
    _check_size(text.count("\n"))
    layout = layout_rows([text_page(text, MAX_ROWS)], lambda t: _date(t) is not None)
    return _layout_sections(layout, card)


def _oldest_first(lines: list[StatementLine]) -> list[StatementLine]:
    order = same_day_order(lines)
    return [x for _, _, x in sorted(zip([y.date for y in lines], order, lines, strict=True),
                                    key=lambda t: (t[0], t[1]))]  # fmt: skip


def _joined(sheets: list[list[list[StatementLine]]]) -> list[list[StatementLine]]:
    """One account spread over sheets (a sheet per month) is one account again when each
    sheet goes on from the balance of the one before it."""
    parts = sorted((_oldest_first(x) for sheet in sheets for x in sheet), key=lambda x: x[0].date)
    out: list[list[StatementLine]] = []
    for part in parts:
        opening = part[0]
        before = next(
            (
                x
                for x in out
                if x[-1].balance_paise is not None
                and opening.balance_paise is not None
                and _follows(opening.balance_paise, x[-1].balance_paise, opening)
            ),
            None,
        )
        # Without balances nothing says that two sheets differ: they are one list.
        if before is None and opening.balance_paise is None:
            before = next((x for x in out if x[-1].balance_paise is None), None)
        if before is None:
            out.append(list(part))
        else:
            before.extend(part)
    return out


def _table_sections(document: Document, card: bool) -> list[list[StatementLine]]:
    sheets: list[list[list[StatementLine]]] = []
    seen = False
    for table in tables(document):
        if not any(columns_of(row) for row in table.rows[:HEADER_ROWS]):
            continue
        seen = True
        found = _sections(table.rows, card)
        if found:
            sheets.append(found)
    if not seen:
        raise StatementError("no-table")
    return sheets[0] if len(sheets) == 1 else _joined(sheets)


def _read_sections(document: Document, card: bool) -> list[list[StatementLine]]:
    try:
        if document.kind == "pdf":
            return _pdf_sections(document.data, card)
        if document.kind == "csv":
            return _text_sections(document.data, card)
        return _table_sections(document, card)
    except TableError as exc:
        raise StatementError(exc.code) from None


def read_statement(document: Document, *, card: bool = False, section: int = 0) -> Statement:
    """``card``: an amount without a Dr or Cr mark is a purchase. A file with several accounts
    gives the one with the most lines, or the next ones by ``section``; the rest are counted so
    the owner is told, never dropped."""
    sections = sorted(_read_sections(document, card), key=len, reverse=True)
    if not sections:
        raise StatementError("no-lines")
    if sum(len(x) for x in sections) > MAX_ROWS:
        raise StatementError("too-many-lines")
    if section >= len(sections):
        raise StatementError("no-section")
    main = sections[section]
    _check_balances(main)
    others = [x for x in sections if x is not main]
    return Statement(main, len(others), sum(len(x) for x in others))


def read_payment_list(document: Document) -> list[StatementLine]:
    """The owner's own list of payments (date, what, amount, maybe a category) from every sheet.
    An amount that does not say its side is money spent."""
    lines = [x for section in _read_sections(document, True) for x in section]
    if not lines:
        raise StatementError("no-lines")
    if len(lines) > MAX_ROWS:
        raise StatementError("too-many-lines")
    return lines


def parse_statement(document: Document, *, card: bool = False) -> list[StatementLine]:
    return read_statement(document, card=card).lines


# Cell readers shared with the Excel tracker import (parsers/excel).
text_cell = _text
money_cell = _money
date_cell = _date
