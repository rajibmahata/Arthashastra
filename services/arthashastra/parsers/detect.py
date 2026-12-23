"""What an uploaded file is, from what stands in it, so the owner need not say (CR-063).

    statement   a bank or card statement
    cas         a consolidated account statement (mutual funds, demat)
    payments    the owner's own list of payments
    assets      the owner's tracker of deposits, provident fund, insurance and loans

Only the kind leaves this module. It is a proposal: each reader still checks its file itself.
"""

from __future__ import annotations

import io
import re

import pdfplumber

from arthashastra.parsers.excel.parse import can_be_assets
from arthashastra.parsers.files import Document
from arthashastra.parsers.statements.columns import columns_of
from arthashastra.parsers.statements.header import hint_from_text
from arthashastra.parsers.statements.parse import HEADER_ROWS
from arthashastra.parsers.tables import TableError, tables

_CAS = re.compile(
    r"consolidated\s+account\s+statement|\bNSDL\s+(?:e-?)?CAS\b|\bCDSL\s+(?:e-?)?CAS\b",
    re.IGNORECASE,
)
_CAS_PROOF = re.compile(
    r"\bCAMS\b|KFin|Karvy|\bNSDL\b|\bCDSL\b|\bfolio\b|mutual\s+fund|demat", re.IGNORECASE
)


def _pdf_kind(data: bytes) -> str:
    try:
        with pdfplumber.open(io.BytesIO(data)) as pdf:
            text = "\n".join(page.extract_text() or "" for page in pdf.pages[:2])
    except Exception:
        return "statement"  # the reader gives the exact reason
    return "cas" if _CAS.search(text) and _CAS_PROOF.search(text) else "statement"


def detect(document: Document) -> str:
    if document.kind == "pdf":
        return _pdf_kind(document.data)
    try:
        sheets = [t.rows for t in tables(document)]
    except TableError:
        return "statement"
    found = [
        (rows[:number], columns)
        for rows in sheets
        for number, row in enumerate(rows[:HEADER_ROWS])
        if (columns := columns_of(row))
    ]
    if not found:
        return "assets" if can_be_assets(document) else "statement"
    above, columns = found[0]
    if any("balance" in c or "debit" in c for _, c in found):
        return "statement"
    if "type" in columns and "category" not in columns:
        return "statement"
    # A bank or a card named above the table. A bank named inside it is only a payment.
    title = hint_from_text("\n".join(" ".join(str(c or "") for c in row) for row in above))
    return "statement" if title.bank or title.kind == "card" else "payments"
