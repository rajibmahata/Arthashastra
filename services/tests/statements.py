"""Made-up bank statements, built in memory: PDF, CSV and XLSX, locked or not."""

from __future__ import annotations

import csv
import io
from collections.abc import Sequence

import openpyxl
import pikepdf
from msoffcrypto.format.ooxml import OOXMLFile
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle

HEADER = ["Date", "Narration", "Chq/Ref No", "Withdrawal Amt", "Deposit Amt", "Closing Balance"]
Row = Sequence[str]

# Opening balance 10,000.00
ROWS: list[Row] = [
    ["01/12/2026", "UPI/P2M/633512345678/SWIGGY", "633512345678", "250.00", "", "9,750.00"],
    ["02/12/2026", "NEFT CR ACME SOFTWARE SALARY", "HDFCN26120112345", "", "85,000.00",
     "94,750.00"],
    ["03/12/2026", "NACH DR BAJAJ FINANCE LTD EMI", "", "15,234.00", "", "79,516.00"],
    ["03/12/2026", "ATM WDL MG ROAD", "000000004567", "2,000.00", "", "77,516.00"],
]  # fmt: skip


def as_csv(rows: Sequence[Row] = ROWS, header: Row = HEADER) -> bytes:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["Statement of account XX1234"])
    writer.writerow(header)
    writer.writerows(rows)
    writer.writerow(["", "Closing Balance", "", "", "", "77,516.00"])
    return out.getvalue().encode()


def as_xlsx(rows: Sequence[Row] = ROWS, header: Row = HEADER, password: str | None = None) -> bytes:
    book = openpyxl.Workbook()
    sheet = book.active
    assert sheet is not None
    sheet.append(["Statement of account XX1234"])
    sheet.append(list(header))
    for row in rows:  # amounts as numbers, as banks write them
        sheet.append(
            [
                float(cell.replace(",", "")) if column >= 3 and cell else cell
                for column, cell in enumerate(row)
            ]
        )
    out = io.BytesIO()
    book.save(out)
    if password is None:
        return out.getvalue()
    locked = io.BytesIO()
    OOXMLFile(io.BytesIO(out.getvalue())).encrypt(password, locked)
    return locked.getvalue()


def as_pdf(rows: Sequence[Row] = ROWS, header: Row = HEADER, password: str | None = None) -> bytes:
    out = io.BytesIO()
    table = Table([list(header), *[list(r) for r in rows]], repeatRows=1)
    table.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.black)]))
    SimpleDocTemplate(out, pagesize=landscape(A4)).build([table])
    if password is None:
        return out.getvalue()
    locked = io.BytesIO()
    with pikepdf.open(io.BytesIO(out.getvalue())) as pdf:
        pdf.save(locked, encryption=pikepdf.Encryption(user=password, owner=password, R=6))
    return locked.getvalue()


def as_merged_pdf(rows: Sequence[Row] = ROWS, header: Row = HEADER, spare_lines: int = 1) -> bytes:
    """A statement drawn as HDFC does: ONE table row whose cells hold every transaction, one line
    each (the narration of the second one wraps onto a second line, with blank lines beside it)."""
    cells: list[list[str]] = [[] for _ in header]
    for number, row in enumerate(rows):
        for column, value in enumerate(row):
            cells[column].append(value)
            if number == 1:  # a wrapped narration: a blank line in every other column
                cells[column].append("CONTINUED" if column == 1 else "")
    for column in cells:
        column.extend([""] * spare_lines)
    out = io.BytesIO()
    table = Table([list(header), ["\n".join(c) for c in cells]])
    table.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.black)]))
    SimpleDocTemplate(out, pagesize=landscape(A4)).build([table])
    return out.getvalue()
