"""The tables of a workbook, a web page or a text file, as rows of cells (CR-063).

One reader per kind, all in memory and all bounded: a small file that claims to be huge costs
nothing. PDFs are read in ``statements.parse`` and ``statements.layout``.
"""

from __future__ import annotations

import csv
import io
import zipfile
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from datetime import date
from html.parser import HTMLParser
from typing import Any

import openpyxl
import xlrd  # type: ignore[import-untyped]
from defusedxml.ElementTree import iterparse

from arthashastra.parsers.files import Document

MAX_ROWS = 20_000
MAX_COLUMNS = 64
_OFFICE = "{urn:oasis:names:tc:opendocument:xmlns:office:1.0}"
_TABLE = "{urn:oasis:names:tc:opendocument:xmlns:table:1.0}"
_TEXT = "{urn:oasis:names:tc:opendocument:xmlns:text:1.0}"
_SS = "{urn:schemas-microsoft-com:office:spreadsheet}"

Rows = list[list[object]]


class TableError(Exception):
    """``code``: no-table or too-many-lines."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class Table:
    name: str
    rows: Rows


class _Budget:
    """Rows over the whole file, so many sheets are as bounded as one."""

    def __init__(self) -> None:
        self.used = 0

    def take(self, rows: int = 1) -> None:
        self.used += rows
        if self.used > MAX_ROWS:
            raise TableError("too-many-lines")


def _xlsx(data: bytes, budget: _Budget) -> Iterator[Table]:
    book = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    try:
        for sheet in book.worksheets:
            rows: Rows = []
            sheet.reset_dimensions()  # the size a file claims is not believed
            for row in sheet.iter_rows(values_only=True, max_col=MAX_COLUMNS):
                rows.append(list(row))
                budget.take()
            yield Table(sheet.title, rows)
    finally:
        book.close()


def _xls(data: bytes, budget: _Budget) -> Iterator[Table]:
    book = xlrd.open_workbook(file_contents=data, logfile=io.StringIO(), ragged_rows=True)
    for sheet in book.sheets():
        budget.take(sheet.nrows)
        rows: Rows = []
        for r in range(sheet.nrows):
            cells: list[object] = []
            for cell in sheet.row_slice(r, 0, min(sheet.row_len(r), MAX_COLUMNS)):
                value: object = cell.value
                if cell.ctype == xlrd.XL_CELL_DATE:
                    try:
                        value = xlrd.xldate_as_datetime(cell.value, book.datemode)
                    except (ValueError, OverflowError):
                        value = None
                elif cell.ctype in (xlrd.XL_CELL_EMPTY, xlrd.XL_CELL_BLANK, xlrd.XL_CELL_ERROR):
                    value = None
                elif cell.ctype == xlrd.XL_CELL_BOOLEAN:
                    value = bool(cell.value)
                cells.append(value)
            rows.append(cells)
        yield Table(sheet.name, rows)


def _count(element: Any, name: str) -> int:
    try:
        return max(1, int(element.get(name) or 1))
    except ValueError:
        return 1


def _ods_value(cell: Any) -> object:
    kind = cell.get(f"{_OFFICE}value-type")
    if kind in ("float", "currency", "percentage"):
        # The exact decimal text of the file, so money never passes through a float.
        return cell.get(f"{_OFFICE}value")
    if kind == "date":
        stamp = str(cell.get(f"{_OFFICE}date-value") or "")[:10]
        try:
            return date.fromisoformat(stamp)
        except ValueError:
            return stamp or None
    text = " ".join("".join(p.itertext()) for p in cell.iter(f"{_TEXT}p"))
    return text or None


def _ods(data: bytes, budget: _Budget) -> Iterator[Table]:
    with zipfile.ZipFile(io.BytesIO(data)) as archive, archive.open("content.xml") as source:
        rows: Rows = []
        for _, element in iterparse(source, events=("end",)):
            if element.tag == f"{_TABLE}table-row":
                cells: list[object] = []
                for cell in element:
                    if cell.tag not in (f"{_TABLE}table-cell", f"{_TABLE}covered-table-cell"):
                        continue
                    repeat = _count(cell, f"{_TABLE}number-columns-repeated")
                    cells.extend([_ods_value(cell)] * min(repeat, MAX_COLUMNS - len(cells)))
                # An empty row "repeated" a million times is the unused rest of the sheet.
                filled = any(c is not None for c in cells)
                repeat = _count(element, f"{_TABLE}number-rows-repeated") if filled else 1
                budget.take(repeat)
                rows.extend(list(cells) for _ in range(repeat))
                element.clear()
            elif element.tag == f"{_TABLE}table":
                yield Table(str(element.get(f"{_TABLE}name") or ""), rows)
                rows = []
                element.clear()


def _xmlss(data: bytes, budget: _Budget) -> Iterator[Table]:
    rows: Rows = []
    for _, element in iterparse(io.BytesIO(data), events=("end",)):
        if element.tag == f"{_SS}Row":
            cells: list[object] = []
            for cell in element.iter(f"{_SS}Cell"):
                at = _count(cell, f"{_SS}Index") if cell.get(f"{_SS}Index") else len(cells) + 1
                cells.extend([None] * (min(at - 1, MAX_COLUMNS) - len(cells)))
                body = cell.find(f"{_SS}Data")
                text = "" if body is None else "".join(body.itertext()).strip()
                stamp = body is not None and body.get(f"{_SS}Type") == "DateTime"
                if len(cells) < MAX_COLUMNS:
                    cells.append((text[:10] if stamp else text) or None)
            budget.take()
            rows.append(cells)
            element.clear()
        elif element.tag == f"{_SS}Worksheet":
            yield Table(str(element.get(f"{_SS}Name") or ""), rows)
            rows = []
            element.clear()


class _Page(HTMLParser):
    """Rows of every table on a page, in order. A table inside a cell gives its own rows."""

    def __init__(self, budget: _Budget) -> None:
        super().__init__(convert_charrefs=True)
        self.rows: Rows = []
        self.budget = budget
        self.open: list[list[object]] = []  # rows being read, the innermost last
        self.cells: list[list[str] | None] = []  # the cell being read in each of them
        self.spans: list[int] = []
        self.hidden = 0

    def _end_cell(self) -> None:
        if self.cells and self.cells[-1] is not None:
            row = self.open[-1]
            row.append(" ".join("".join(self.cells[-1]).split()) or None)
            row.extend([None] * min(self.spans[-1] - 1, MAX_COLUMNS - len(row)))
            self.cells[-1] = None

    def _end_row(self) -> None:
        if self.open:
            self._end_cell()
            self.rows.append(self.open.pop()[:MAX_COLUMNS])
            self.cells.pop()
            self.spans.pop()
            self.budget.take()

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in ("script", "style"):
            self.hidden += 1
        elif tag == "tr":
            # </tr> is optional: a new row ends the last one, unless a cell holds a new table.
            if self.open and self.cells[-1] is None:
                self._end_row()
            self.budget.take(0 if len(self.open) < 20 else MAX_ROWS + 1)
            self.open.append([])
            self.cells.append(None)
            self.spans.append(1)
        elif tag in ("td", "th") and self.open:
            self._end_cell()
            span = next((v for k, v in attrs if k == "colspan"), None) or "1"
            self.spans[-1] = min(int(span), MAX_COLUMNS) if span.isdecimal() else 1
            self.cells[-1] = []
        elif tag == "br":
            self.handle_data(" ")

    def handle_endtag(self, tag: str) -> None:
        if tag in ("script", "style"):
            self.hidden = max(0, self.hidden - 1)
        elif tag in ("td", "th"):
            self._end_cell()
        elif tag == "tr":
            self._end_row()

    def handle_data(self, data: str) -> None:
        if self.cells and not self.hidden:
            cell = self.cells[-1]
            if cell is not None:
                cell.append(data)


def plain_text(data: bytes) -> str:
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("cp1252", errors="replace")


def _html(data: bytes, budget: _Budget) -> Iterator[Table]:
    page = _Page(budget)
    page.feed(plain_text(data))
    page.close()
    while page.open:  # the last rows of a page that never closes them
        page._end_row()
    yield Table("", page.rows)


DELIMITERS = (",", ";", "\t", "|", "~", "^")


def delimited(text: str, delimiter: str) -> Rows:
    budget = _Budget()
    rows: Rows = []
    try:
        for record in csv.reader(io.StringIO(text), delimiter=delimiter):
            rows.append(list(record[:MAX_COLUMNS]))
            budget.take()
    except csv.Error:
        raise TableError("no-table") from None
    return rows


def _csv(data: bytes, _: _Budget) -> Iterable[Table]:
    """The delimiter that gives the most columns over the first lines."""
    text = plain_text(data)
    head = [line for line in text[:20_000].splitlines() if line.strip()][:60]
    best = max(DELIMITERS, key=lambda d: sum(line.count(d) for line in head))
    return [Table("", delimited(text, best))]


_READERS = {"xlsx": _xlsx, "xls": _xls, "ods": _ods, "xmlss": _xmlss, "html": _html, "csv": _csv}


def tables(document: Document) -> list[Table]:
    """Every sheet of the file (one for a page or text). A PDF has none here."""
    reader = _READERS.get(document.kind)
    if reader is None:
        raise TableError("no-table")
    try:
        return list(reader(document.data, _Budget()))
    except TableError:
        raise
    except Exception:  # the libraries raise many types on a broken file
        raise TableError("no-table") from None


__all__ = ["Rows", "Table", "TableError", "delimited", "plain_text", "tables"]
