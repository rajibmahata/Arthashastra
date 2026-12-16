"""The owner's Excel tracker to other assets (FD, RD, PPF, EPF, NPS, gold, insurance, other).

The layout is the owner's own, so the app first proposes a column mapping from the header words
and the owner confirms it; the mapping is then saved on the device and used for later imports.
Money is integer paise. Everything is in memory.
"""

from __future__ import annotations

import io
import re
from dataclasses import dataclass, field
from datetime import date
from typing import Any

import openpyxl

from arthashastra.parsers.files import Document
from arthashastra.parsers.statements.parse import date_cell, money_cell, text_cell

MAX_ROWS = 5_000
MAX_COLUMNS = 40
HEADER_SEARCH_ROWS = 25
KINDS = ("fd", "rd", "ppf", "epf", "nps", "gold", "insurance", "other")
ROLES = ("name", "value", "kind", "maturity_on", "premium_due_on")
# Words in a header that point at a role; the first list entry that fits wins.
_HINTS: dict[str, tuple[str, ...]] = {
    "value": (
        "current value",
        "market value",
        "present value",
        "maturity value",
        "value",
        "balance",
        "amount",
    ),
    "name": ("particulars", "name", "description", "scheme", "investment", "instrument", "asset"),
    "kind": ("asset type", "type", "category", "kind", "class"),
    "maturity_on": ("maturity date", "matures", "maturity", "end date"),
    "premium_due_on": ("premium due", "next premium", "due date", "next due"),
}
_KIND_WORDS = (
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


@dataclass
class Imported:
    assets: list[Asset] = field(default_factory=list)
    skipped: int = 0


def _book(document: Document) -> Any:
    if document.kind != "xlsx":
        raise ExcelError("unsupported-sheet")
    try:
        return openpyxl.load_workbook(io.BytesIO(document.data), read_only=True, data_only=True)
    except Exception:
        raise ExcelError("unsupported-sheet") from None


def _rows(sheet: Any, limit: int) -> list[list[object]]:
    out: list[list[object]] = []
    for row in sheet.iter_rows(values_only=True, max_col=MAX_COLUMNS):
        out.append(list(row))
        if len(out) > limit:
            raise ExcelError("too-many-rows")
    return out


def _header_row(rows: list[list[object]]) -> int | None:
    for i, row in enumerate(rows[:HEADER_SEARCH_ROWS]):
        cells = [text_cell(c).lower() for c in row if text_cell(c)]
        if len(cells) >= 2 and not any(re.fullmatch(r"[\d.,]+", c) for c in cells):
            return i + 1
    return None


def _propose_columns(headers: list[str]) -> dict[str, str]:
    taken: set[str] = set()
    found: dict[str, str] = {}
    for role in ("value", "maturity_on", "premium_due_on", "kind", "name"):
        for hint in _HINTS[role]:
            hit = next((h for h in headers if h not in taken and hint in h.lower()), None)
            if hit:
                found[role] = hit
                taken.add(hit)
                break
    return found


def propose(document: Document) -> Proposal:
    """Sheets with their header rows, and a mapping guessed from the header words."""
    book = _book(document)
    sheets: list[SheetInfo] = []
    best: tuple[int, str, int, dict[str, str]] | None = None
    for sheet in book.worksheets:
        rows = _rows(sheet, MAX_ROWS)
        header = _header_row(rows)
        if header is None:
            continue
        columns = [text_cell(c) for c in rows[header - 1] if text_cell(c)]
        sheets.append(SheetInfo(sheet.title, header, columns))
        mapping = _propose_columns(columns)
        score = len(mapping) + (10 if {"name", "value"} <= mapping.keys() else 0)
        if best is None or score > best[0]:
            best = (score, sheet.title, header, mapping)
    if not sheets:
        raise ExcelError("no-header")
    return Proposal(
        sheets, best[1] if best else None, best[2] if best else None, best[3] if best else {}
    )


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


def read_assets(
    document: Document,
    *,
    sheet: str,
    header_row: int,
    columns: dict[str, str],
    default_kind: str = "other",
) -> Imported:
    """Rows of the tracker as other assets, with the mapping the owner confirmed."""
    if not {"name", "value"} <= columns.keys():
        raise ExcelError("missing-column")
    book = _book(document)
    if sheet not in book.sheetnames:
        raise ExcelError("unsupported-sheet")
    rows = _rows(book[sheet], MAX_ROWS)
    if not 1 <= header_row <= len(rows):
        raise ExcelError("no-header")
    headers = [text_cell(c) for c in rows[header_row - 1]]
    index: dict[str, int] = {}
    for role, header in columns.items():
        if role not in ROLES:
            raise ExcelError("missing-column")
        match = [i for i, h in enumerate(headers) if h.lower() == header.lower()]
        if not match:
            raise ExcelError("missing-column")
        index[role] = match[0]
    out = Imported()
    for row in rows[header_row:]:

        def cell(role: str, row: list[object] = row) -> object:
            i = index.get(role)
            return row[i] if i is not None and i < len(row) else None

        name = text_cell(cell("name"))
        if not name and not text_cell(cell("value")):
            continue  # an empty line
        if re.match(r"(?i)(grand\s+)?total\b", name):
            continue
        try:
            money = money_cell(cell("value"))
        except Exception:
            money = None
        if not name or money is None or money[0] < 0:
            out.skipped += 1
            continue
        out.assets.append(
            Asset(
                name[:120],
                _kind(cell("kind"), name, default_kind),
                money[0],
                _day(cell("maturity_on")),
                _day(cell("premium_due_on")),
            )
        )
    if not out.assets:
        raise ExcelError("no-rows")
    return out
