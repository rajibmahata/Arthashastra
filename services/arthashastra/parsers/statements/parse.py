"""Bank statement tables (PDF, CSV, XLSX) to lines. Columns are found by their header words.

A statement is read exactly or not at all: a line with money that cannot be read, or balances
that do not follow from the amounts, refuse the whole file. Money is never a float.
"""

from __future__ import annotations

import csv
import io
import re
import time
import zlib
from base64 import a85decode
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace
from datetime import date, datetime
from decimal import Decimal
from typing import Any

import openpyxl
import pdfplumber
import pikepdf

from arthashastra.parsers.files import Document, FileError

MAX_ROWS = 20_000
MAX_PAGES = 500
MAX_COLUMNS = 64
MAX_NARRATION = 500
MAX_PDF_SECONDS = 60
# Decoded size of the streams of a PDF. A page of a statement is far below the first.
MAX_STREAM_BYTES = 4_000_000
MAX_DECODED_BYTES = 60_000_000
_DATE_FORMATS = (
    "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%d/%m/%y", "%d-%m-%y", "%d-%b-%Y", "%d-%b-%y",
    "%d %b %Y", "%d %b %y", "%Y-%m-%d",
)  # fmt: skip
_MONEY = re.compile(r"(-?)(\d+)(?:\.(\d{1,2}))?")
# A total or balance row, named at the start of its first words.
_FOOTER = re.compile(
    r"(?:(?:grand|page|sub|transaction)\s*)?totals?\b|(?:opening|closing)\s+balance\b|"
    r"(?:balance\s+)?[bc]/f\b",
    re.IGNORECASE,
)
_DIRECTIONS = {"dr": "debit", "debit": "debit", "d": "debit",
               "cr": "credit", "credit": "credit", "c": "credit"}  # fmt: skip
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


class StatementError(Exception):
    """``code``: no-table, no-lines, unreadable-line, no-direction, balance-mismatch or
    too-many-lines. The message never quotes the file."""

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
    if text in ("", "-"):
        return None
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
    text = _text(value)
    if not any(c.isdigit() for c in text):
        return None
    words = text.split(" ")
    for candidate in (" ".join(words[:3]), words[0]):
        for pattern in _DATE_FORMATS:
            try:
                return datetime.strptime(candidate, pattern).date()
            except ValueError:
                continue
    return None


def _field(name: str) -> str | None:
    words = set(name.split())
    if name.startswith("amount"):
        return "amount"
    both = words & {"dr", "debit"} and words & {"cr", "credit"}
    if both or "type" in words or name == "drcr":
        return "type"
    if name in ("date", "txn date", "transaction date", "tran date", "posting date"):
        return "date"
    if name.startswith(("narration", "description", "particulars", "remarks")) or name in (
        "details",
        "transaction details",
        "transaction description",
    ):
        return "narration"
    # "Transaction Reference", "Transaction Particulars" and the like: the text of the
    # payment, not a date or an amount.
    if name.startswith("transaction ") and words & {
        "reference",
        "particulars",
        "remarks",
        "narration",
    }:
        return "narration"
    if "ref" in name.split() or name.startswith(("chq", "cheque", "ref")):
        return "ref"
    if "balance" in name:
        return "balance"
    if "withdrawal" in name or name.startswith("debit"):
        return "debit"
    if "deposit" in name or name.startswith("credit"):
        return "credit"
    return None


def _columns(row: Row) -> dict[str, int] | None:
    """Column of each field if this row is the header."""
    found: dict[str, int] = {}
    value_date = None
    for index, cell in enumerate(row):
        name = re.sub(r"[^a-z]+", " ", _text(cell).lower()).strip()
        if name.startswith("value d"):
            value_date = index
            continue
        field = _field(name)
        if field:
            found.setdefault(field, index)
    if value_date is not None:
        found.setdefault("date", value_date)
    complete = {"date", "narration"} <= found.keys() and (
        {"debit", "credit"} <= found.keys() or "amount" in found
    )
    return found if complete else None


def _delimited(data: bytes) -> list[list[object]]:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = data.decode("cp1252", errors="replace")
    for delimiter in (",", ";", "\t", "|"):
        try:
            rows: list[list[object]] = []
            for record in csv.reader(io.StringIO(text), delimiter=delimiter):
                rows.append(list(record[:MAX_COLUMNS]))
                _check_size(len(rows))
        except csv.Error:
            raise StatementError("no-table") from None
        if any(_columns(row) for row in rows[:50]):
            return rows
    raise StatementError("no-table")


def _sheets(data: bytes) -> list[list[object]]:
    try:
        book = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        total = 0
        for sheet in book.worksheets:
            rows: list[list[object]] = []
            sheet.reset_dimensions()  # the size a file claims is not believed
            for row in sheet.iter_rows(values_only=True, max_col=MAX_COLUMNS):
                rows.append(list(row))
                total += 1
                _check_size(total)
            if any(_columns(row) for row in rows[:50]):
                return rows
    except StatementError:
        raise
    except Exception:  # openpyxl raises many types on a broken file
        raise StatementError("no-table") from None
    raise StatementError("no-table")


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


def _pages(data: bytes) -> list[list[object]]:
    rows: list[list[object]] = []
    started = time.monotonic()
    try:
        _check_streams(data)
        with pdfplumber.open(io.BytesIO(data)) as pdf:
            if len(pdf.pages) > MAX_PAGES:
                raise StatementError("too-many-lines")
            for page in pdf.pages:
                words: list[dict[str, Any]] | None = None
                for table in page.find_tables():
                    for geometry, cells in zip(table.rows, table.extract(), strict=False):
                        if _merged(cells):
                            words = words if words is not None else page.extract_words()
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
    return rows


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


def _line(row: Row, columns: dict[str, int], day: date, card: bool) -> StatementLine | None:
    def cell(field: str) -> object:
        index = columns.get(field)
        return row[index] if index is not None and index < len(row) else None

    if {"debit", "credit"} <= columns.keys():
        debit, credit = _money(cell("debit")), _money(cell("credit"))
        out, into = (debit[0] if debit else 0), (credit[0] if credit else 0)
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
        direction = _direction(_text(cell("type")), mark, card)
        if amount < 0:
            raise StatementError("no-direction")
    balance = _money(cell("balance"))
    narration = _text(cell("narration"))[:MAX_NARRATION]
    ref = _text(cell("ref")).lstrip("0")
    if len(ref) > 35 or not _REF.fullmatch(ref):
        ref = _reference(narration)
    signed = None
    if balance is not None:
        signed = -balance[0] if balance[1] == "debit" else balance[0]
    return StatementLine(day, narration, amount, direction, signed, ref or None)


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


def _sections(rows: Iterable[Row], card: bool) -> list[list[StatementLine]]:
    """The lines of each account in the file. A header that comes again starts a new account
    only when the first line under it does not follow from the last line above it (a next page
    does)."""
    columns: dict[str, int] | None = None
    sections: list[list[StatementLine]] = [[]]
    fresh = False  # a header was just seen: the next line may start another account
    stray: StatementError | None = None  # money without a date: an error only if payments follow it
    for row in rows:
        header = _columns(row)
        if header:
            columns = header
            fresh = bool(sections[-1])
            continue
        if columns is None or len(row) <= max(columns["date"], columns["narration"]):
            continue
        lines = sections[-1]
        day = _date(row[columns["date"]])
        if day is not None:
            line = _line(row, columns, day, card)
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
    if any(_columns(r) for r in rows):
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


def read_statement(document: Document, *, card: bool = False) -> Statement:
    """``card``: an amount without a Dr or Cr mark is a purchase. A file with several accounts
    gives the one with the most lines; the rest are counted so the owner is told, never dropped."""
    read = {"csv": _delimited, "xlsx": _sheets, "pdf": _pages}[document.kind]
    sections = _all_sections(read(document.data), card)
    if not sections:
        raise StatementError("no-lines")
    main = max(sections, key=len)
    if sum(len(x) for x in sections) > MAX_ROWS:
        raise StatementError("too-many-lines")
    _check_balances(main)
    others = [x for x in sections if x is not main]
    return Statement(main, len(others), sum(len(x) for x in others))


def parse_statement(document: Document, *, card: bool = False) -> list[StatementLine]:
    return read_statement(document, card=card).lines


# Cell readers shared with the Excel tracker import (parsers/excel).
text_cell = _text
money_cell = _money
date_cell = _date
