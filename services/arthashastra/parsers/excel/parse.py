"""The owner's tracker to other assets (FD, RD, PPF, EPF, NPS, gold, insurance, other) and loans.

A loan is money owed: the app keeps it apart and takes it away from net worth.

The layout is the owner's own, so the app first proposes a column mapping from the header words
and the owner confirms it; the mapping is then saved on the device and used for later imports.
Money is integer paise. Everything is in memory.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date

from arthashastra.parsers.files import Document
from arthashastra.parsers.statements.parse import date_cell, money_cell, text_cell
from arthashastra.parsers.tables import Table, TableError, tables

MAX_ROWS = 5_000
HEADER_SEARCH_ROWS = 25
KINDS = ("fd", "rd", "ppf", "epf", "nps", "gold", "insurance", "loan", "other")
ROLES = ("name", "value", "kind", "maturity_on", "premium_due_on", "emi")
# Words in a header that point at a role; the first list entry that fits wins.
_HINTS: dict[str, tuple[str, ...]] = {
    "value": (
        "current value",
        "market value",
        "present value",
        "maturity value",
        "outstanding",
        "value",
        "balance",
        "amount",
        "principal",
    ),
    "name": (
        "particulars",
        "name",
        "description",
        "scheme",
        "investment",
        "instrument",
        "asset",
        "lender",
        "loan",
        "bank",
        "policy",
    ),
    "kind": ("asset type", "type", "category", "kind", "class"),
    "maturity_on": ("maturity date", "matures", "maturity", "end date"),
    "emi": ("emi", "instalment", "installment"),
    "premium_due_on": ("premium due", "next premium", "due date", "next due"),
}
_KIND_WORDS = (
    # Money lent to someone is owned, not owed. A credit card is owed, like a loan.
    ("other", ("loan given", "lent", "loan to")),
    (
        "loan",
        (
            "loan",
            "loans",
            "mortgage",
            "liability",
            "liabilities",
            "borrowed",
            "borrowing",
            "overdraft",
            "credit card",
            "credit cards",
            "creditcard",
            "card dues",
            "card due",
            "card outstanding",
            "card bill",
        ),
    ),
    ("fd", ("fd", "fixed deposit", "term deposit")),
    ("rd", ("rd", "recurring deposit")),
    ("ppf", ("ppf", "public provident")),
    ("epf", ("epf", "pf", "provident", "employee provident")),
    ("nps", ("nps", "pension")),
    ("gold", ("gold", "sgb", "sovereign")),
    ("insurance", ("insurance", "lic", "policy", "ulip", "term plan")),
)


class ExcelError(Exception):
    """``code``: unsupported-sheet, no-header, missing-column, too-many-rows or no-rows."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass
class SheetInfo:
    name: str
    header_row: int
    columns: list[str]


@dataclass
class Proposal:
    sheets: list[SheetInfo]
    sheet: str | None
    header_row: int | None
    columns: dict[str, str]


@dataclass
class Asset:
    name: str
    kind: str
    value_paise: int
    maturity_on: str | None
    premium_due_on: str | None
    emi_paise: int | None = None


@dataclass
class Imported:
    assets: list[Asset] = field(default_factory=list)
    skipped: int = 0
    # Sheets with something in them that the mapping does not fit, so the owner is told.
    unread_sheets: list[str] = field(default_factory=list)


def _sheets(document: Document) -> list[Table]:
    if document.kind == "pdf":
        raise ExcelError("unsupported-sheet")
    try:
        found = tables(document)
    except TableError as exc:
        too_long = exc.code == "too-many-lines"
        raise ExcelError("too-many-rows" if too_long else "unsupported-sheet") from None
    if any(len(t.rows) > MAX_ROWS for t in found):
        raise ExcelError("too-many-rows")
    return found


def _header_rows(rows: list[list[object]]) -> list[int]:
    """Row numbers (from 1) that could be the header: words only, at least two of them."""
    out = []
    for i, row in enumerate(rows[:HEADER_SEARCH_ROWS]):
        cells = [text_cell(c).lower() for c in row if text_cell(c)]
        if len(cells) >= 2 and not any(re.fullmatch(r"[\d.,]+", c) for c in cells):
            out.append(i + 1)
    return out


def _propose_columns(headers: list[str]) -> dict[str, str]:
    taken: set[str] = set()
    found: dict[str, str] = {}
    for role in ("emi", "value", "maturity_on", "premium_due_on", "kind", "name"):
        for hint in _HINTS[role]:
            hit = next(
                (h for h in headers if h not in taken and re.search(rf"\b{hint}", h.lower())), None
            )
            if hit:
                found[role] = hit
                taken.add(hit)
                break
    return found


def _score(mapping: dict[str, str]) -> int:
    return len(mapping) + (10 if {"name", "value"} <= mapping.keys() else 0)


def _best_header(rows: list[list[object]]) -> tuple[int, list[str], dict[str, str]] | None:
    """A title line above the table also looks like a header: the row that says most wins."""
    options = []
    for number in _header_rows(rows):
        columns = [text_cell(c) for c in rows[number - 1] if text_cell(c)]
        options.append((number, columns, _propose_columns(columns)))
    return max(options, key=lambda o: _score(o[2])) if options else None


def propose(document: Document) -> Proposal:
    """Sheets with their header rows, and a mapping guessed from the header words."""
    sheets: list[SheetInfo] = []
    best: tuple[int, str, int, dict[str, str]] | None = None
    for sheet in _sheets(document):
        header = _best_header(sheet.rows)
        if header is None:
            continue
        number, columns, mapping = header
        sheets.append(SheetInfo(sheet.name, number, columns))
        if best is None or _score(mapping) > best[0]:
            best = (_score(mapping), sheet.name, number, mapping)
    if not sheets:
        raise ExcelError("no-header")
    return Proposal(
        sheets, best[1] if best else None, best[2] if best else None, best[3] if best else {}
    )


def can_be_assets(document: Document) -> bool:
    try:
        return {"name", "value"} <= propose(document).columns.keys()
    except ExcelError:
        return False


def _kind(cell: object, name: str, default: str) -> str:
    text = f" {text_cell(cell).lower()} "
    for kind, words in _KIND_WORDS:
        if any(re.search(rf"\b{re.escape(w)}\b", text) for w in words):
            return kind
    if text.strip() and text.strip() in KINDS:
        return text.strip()
    lowered = f" {name.lower()} "
    for kind, words in _KIND_WORDS:
        if not text.strip() and any(re.search(rf"\b{re.escape(w)}\b", lowered) for w in words):
            return kind
    return default if default in KINDS else "other"


def _day(cell: object) -> str | None:
    found: date | None = date_cell(cell) if cell not in (None, "") else None
    return found.isoformat() if found else None


def _index(
    rows: list[list[object]], header_row: int, columns: dict[str, str]
) -> tuple[int, dict[str, int]] | None:
    """Where the header with every mapped column stands: the given row first, then near the
    top, because a line added above the table moves it."""
    for number in [header_row, *range(1, HEADER_SEARCH_ROWS + 1)]:
        if not 1 <= number <= len(rows):
            continue
        headers = [text_cell(c).lower() for c in rows[number - 1]]
        if all(h.lower() in headers for h in columns.values()):
            return number, {role: headers.index(h.lower()) for role, h in columns.items()}
    return None


def _read_rows(
    rows: list[list[object]], index: dict[str, int], default: str, out: Imported
) -> None:
    for row in rows:

        def cell(role: str, row: list[object] = row) -> object:
            i = index.get(role)
            return row[i] if i is not None and i < len(row) else None

        name = text_cell(cell("name"))
        if not name and not text_cell(cell("value")):
            continue  # an empty line
        if re.match(r"(?i)(grand\s+|sub\s*)?total\b", name):
            continue
        try:
            money = money_cell(cell("value"))
            emi = money_cell(cell("emi"))
        except Exception:
            money = emi = None
        kind = _kind(cell("kind"), name, default)
        # What is owed is sometimes written with a minus sign.
        if money is not None and kind == "loan":
            money = (abs(money[0]), None)
        if not name or money is None or money[0] < 0:
            out.skipped += 1
            continue
        out.assets.append(
            Asset(
                name[:120],
                kind,
                money[0],
                _day(cell("maturity_on")),
                _day(cell("premium_due_on")),
                abs(emi[0]) if emi and kind == "loan" else None,
            )
        )


def read_assets(
    document: Document,
    *,
    sheet: str,
    header_row: int,
    columns: dict[str, str],
    default_kind: str = "other",
) -> Imported:
    """Rows of the tracker as other assets and loans, with the mapping the owner confirmed.
    Every sheet with the same columns is read, and a sheet with other columns that clearly
    say name and value is read by its own words. Any other sheet with rows is reported."""
    if not {"name", "value"} <= columns.keys() or not columns.keys() <= set(ROLES):
        raise ExcelError("missing-column")
    out = Imported()
    mapped = False
    others: list[tuple[Table, str]] = []
    for table in _sheets(document):
        # A sheet called "Loans" or "PPF" says what its rows are.
        named = _kind(table.name, "", default_kind)
        at = _index(table.rows, header_row, columns)
        if at is None:
            others.append((table, named))
            continue
        mapped = True
        _read_rows(table.rows[at[0] :], at[1], named, out)
    if not mapped:
        raise ExcelError("missing-column")
    for table, named in others:
        header = _best_header(table.rows)
        if header is not None and {"name", "value"} <= header[2].keys():
            found = _index(table.rows, header[0], header[2])
            if found is not None:
                _read_rows(table.rows[found[0] :], found[1], named, out)
                continue
        if any(len([c for c in row if text_cell(c)]) >= 2 for row in table.rows):
            out.unread_sheets.append(table.name[:100])
    if not out.assets:
        raise ExcelError("no-rows")
    return out
