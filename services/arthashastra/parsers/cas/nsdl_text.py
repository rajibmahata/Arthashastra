"""The parts of an NSDL CAS that casparser leaves out: shares, ETFs, REITs and bonds held in a
demat account, and the transactions of folios and demat accounts.

casparser reads the mutual fund folios of an NSDL statement but returns no equities and no
bonds for the demat account, and no transactions, without any warning. This module reads the
statement text (in memory, never saved) and checks itself: every section of the statement
prints a "Sub Total", and what was read must add up to it. A section that does not add up is
reported as a failed check, so the owner is told instead of getting a silently short total.

Only sections that are understood are read. Nothing here keeps a name, PAN, address, phone,
DP ID, client ID or order number.
"""

from __future__ import annotations

import io
import re
from dataclasses import dataclass, field
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

_NUM = r"\(?-?[\d,]+\.\d+\)?"
_DATE = r"\d{2}-[A-Za-z]{3}-\d{4}"
_ISIN = r"[A-Z]{2}[A-Z0-9]{9}\d"

_SECTION = re.compile(
    r"^(Equities|Mutual Funds|Mutual Fund Folios|Sovereign Gold Bonds|Corporate Bonds|"
    r"Government Securities|Preference Shares|Securitised Instruments|Money Market Instruments"
    r"|Alternate Investment Funds|Others?)\s*\((?:[A-Z]{1,3})\)"
)
_EQUITY_NAME = re.compile(
    rf"^(?P<name>.+?)\s+[\d.]+\s+(?P<qty>[\d,]+)\s+(?P<price>{_NUM})\s+(?P<value>{_NUM})$"
)
_UNITS_ROW = re.compile(
    rf"^(?P<isin>{_ISIN})\s+(?P<name>.+?)\s+(?P<qty>[\d,]+(?:\.\d+)?)\s+(?P<price>{_NUM})\s+(?P<value>{_NUM})$"
)
_SGB_ROW = re.compile(
    rf"^(?P<isin>IN\d{{10}})\s+(?:(?P<issuer>[A-Z][A-Z ]+?)\s+)?[\d.]+\s+{_DATE}\s+"
    rf"(?P<qty>[\d,]+)\s+{_NUM}\s+"
    rf"(?P<price>{_NUM})\s+(?P<value>{_NUM})$"
)
_ISIN_ONLY = re.compile(rf"^(?P<isin>{_ISIN})$")
_FOLIO_HEAD = re.compile(rf"^ISIN\s*:\s*(?P<isin>{_ISIN})\s*-\s*(?P<rest>.+)$")
_FOLIO_ROW = re.compile(
    rf"^(?P<date>{_DATE})\s+(?P<desc>.+?)\s+(?P<amount>{_NUM})\s+(?:(?P<stamp>{_NUM})\s+)?"
    rf"(?P<nav>{_NUM})\s+(?P<nav2>{_NUM})\s+(?P<units>{_NUM})$"
)
_DEMAT_ROW = re.compile(
    rf"^(?P<date>{_DATE})\s+(?:\S*\d{{4,}}\S*\s+)?(?P<desc>.+?)\s+(?P<open>{_NUM})\s+(?P<debit>{_NUM})\s+"
    rf"(?P<credit>{_NUM})\s+(?P<close>{_NUM})$"
)
_BALANCE_NUM = re.compile(r"\s([\d,]+\.\d{3})$")
_LAST_AMOUNT = re.compile(rf"({_NUM})$")
_SUBTOTAL_LETTERS = frozenset("SubTotal")
_LISTED_TRUSTS = ("REIT", "INVIT", "TRUST")


@dataclass
class Row:
    isin: str
    name: str
    kind: str  # equity, mutual_fund, bond
    units: Decimal
    price: Decimal
    value_paise: int
    section: str


@dataclass
class Txn:
    isin: str
    folio_last4: str | None
    date: str
    kind: str
    units: Decimal
    amount_paise: int | None
    nav: Decimal | None


@dataclass
class Check:
    label: str
    printed_paise: int
    read_paise: int

    @property
    def ok(self) -> bool:
        return self.printed_paise == self.read_paise


@dataclass
class Extras:
    rows: list[Row] = field(default_factory=list)
    txns: list[Txn] = field(default_factory=list)
    printed: dict[str, int] = field(default_factory=dict)  # section name -> printed sub total
    unread: int = 0  # dated lines or balances that did not add up


def _num(text: str) -> Decimal:
    t = text.strip()
    negative = t.startswith("(") or t.startswith("-")
    value = Decimal(re.sub(r"[^\d.]", "", t))
    return -value if negative else value


def _paise(value: Decimal) -> int:
    return int((value * 100).quantize(Decimal(1), ROUND_HALF_UP))


def _day(text: str) -> str:
    return datetime.strptime(text.title(), "%d-%b-%Y").date().isoformat()


def _is_subtotal(line: str) -> bool:
    """The label is "Sub Total", sometimes printed over a Hindi copy and so letter-tripled."""
    m = _LAST_AMOUNT.search(line)
    if not m or not re.search(r"[A-Za-z]", line):
        return False
    letters = {c for c in line[: m.start()] if c.isalpha()}
    return bool(letters) and letters <= _SUBTOTAL_LETTERS and {"S", "u", "b", "T"} <= letters


def _last4(text: str | None) -> str | None:
    cleaned = re.sub(r"[^A-Za-z0-9]", "", text or "")
    return cleaned[-4:] if cleaned else None


def _kind_of_transaction(description: str) -> str:
    d = description.lower()
    if "switch" in d and "out" in d:
        return "switch_out"
    if "switch" in d:
        return "switch_in"
    if "redemption" in d or "sell" in d:
        return "redemption"
    if "incme" in d or "income distrb" in d or "idcw" in d or "dividend" in d:
        return "dividend_reinvest" if "reinv" in d else "dividend_payout"
    if "systematic" in d or "sip" in d or "standing instruction" in d:
        return "sip"
    return "purchase"


def _holdings(lines: list[str], out: Extras) -> None:
    section = ""
    i = 0
    while i < len(lines):
        line = lines[i].strip()
        head = _SECTION.match(line)
        if head:
            section = head.group(1)
            i += 1
            continue
        if not section:
            i += 1
            continue
        if _is_subtotal(line):
            m = _LAST_AMOUNT.search(line)
            if m and section not in out.printed:
                out.printed[section] = _paise(_num(m.group(1)))
            section = ""
            i += 1
            continue
        if section == "Equities":
            only = _ISIN_ONLY.match(line)
            row = _EQUITY_NAME.match(lines[i + 1].strip()) if only and i + 1 < len(lines) else None
            if only and row:
                out.rows.append(
                    Row(only.group("isin"), row.group("name"), "equity", _num(row.group("qty")),
                        _num(row.group("price")), _paise(_num(row.group("value"))), section)
                )  # fmt: skip
                i += 2
                continue
        elif section == "Mutual Funds":
            row = _UNITS_ROW.match(line)
            if row:
                name = row.group("name")
                kind = "equity" if any(t in name.upper() for t in _LISTED_TRUSTS) else "mutual_fund"
                out.rows.append(
                    Row(row.group("isin"), name, kind, _num(row.group("qty")),
                        _num(row.group("price")), _paise(_num(row.group("value"))), section)
                )  # fmt: skip
        elif section == "Sovereign Gold Bonds":
            row = _SGB_ROW.match(line)
            if row:
                # The bond's own name follows on the next lines, for example
                # "Government of India - SGB 2021-22" then "SERIES I".
                tail = [t.strip() for t in lines[i + 1 : i + 3]]
                text = " ".join(
                    t for t in tail if re.match(r"^(Government of India|SERIES)", t, re.I)
                )
                out.rows.append(
                    Row(row.group("isin"), text or "Sovereign Gold Bond", "bond",
                        _num(row.group("qty")),
                        _num(row.group("price")), _paise(_num(row.group("value"))), section)
                )  # fmt: skip
        i += 1


def _transactions(lines: list[str], out: Extras) -> None:
    """Folio transactions (with a Folio-no) and demat transactions (balance columns)."""
    isin: str | None = None
    folio: str | None = None
    opening: Decimal | None = None
    closing: Decimal | None = None
    net = Decimal(0)
    in_folio = False

    def finish() -> None:
        nonlocal opening, closing, net
        if in_folio and opening is not None and closing is not None and opening + net != closing:
            out.unread += 1
        opening = closing = None
        net = Decimal(0)

    for idx, raw in enumerate(lines):
        line = raw.strip()
        head = _FOLIO_HEAD.match(line)
        if head:
            finish()
            isin = head.group("isin")
            nearby = " ".join([head.group("rest"), *[x.strip() for x in lines[idx + 1 : idx + 2]]])
            m = re.search(r"Folio-no\s*-\s*([A-Za-z0-9/]+)", nearby)
            in_folio = m is not None
            folio = _last4(m.group(1)) if m else None
            continue
        if isin is None:
            continue
        if re.match(r"^\*+\s*End of Statement", line, re.I) or re.search(r"End of Statement", line):
            finish()
            isin = None
            continue
        row = _FOLIO_ROW.match(line) if in_folio else None
        if row:
            units = abs(_num(row.group("units")))
            nav = _num(row.group("nav"))
            amount = abs(_num(row.group("amount")))
            kind = _kind_of_transaction(row.group("desc"))
            sign = Decimal(-1) if kind in ("redemption", "switch_out") else Decimal(1)
            net += sign * units
            if abs(amount - units * nav) > max(Decimal("1"), amount / 100):
                out.unread += 1
            gross = amount + (abs(_num(row.group("stamp"))) if row.group("stamp") else Decimal(0))
            out.txns.append(
                Txn(isin, folio, _day(row.group("date")), kind, units,
                    _paise(gross if kind not in ("redemption", "switch_out") else amount), nav)
            )  # fmt: skip
            continue
        demat = None if in_folio else _DEMAT_ROW.match(line)
        if demat:
            moved = _num(demat.group("credit")) - _num(demat.group("debit"))
            out.txns.append(
                Txn(isin, None, _day(demat.group("date")),
                    _kind_of_transaction(demat.group("desc")),
                    abs(moved), None, None)
            )  # fmt: skip
            if moved < 0:
                out.txns[-1].kind = "redemption"
            if _num(demat.group("open")) + moved != _num(demat.group("close")):
                out.unread += 1
            continue
        if in_folio and not re.match(_DATE, line):
            m = _BALANCE_NUM.search(" " + line)
            if m and not re.search(r"\d{2}-[A-Za-z]{3}-\d{4}", line):
                value = _num(m.group(1))
                if opening is None:
                    opening = value
                else:
                    closing = value
        elif re.match(_DATE, line) and in_folio:
            out.unread += 1  # a dated line in a folio that is not a transaction row we can read
    finish()


def read_extras(pdf_bytes: bytes) -> Extras:
    """Read the extra sections of an NSDL CAS held in memory (already unlocked)."""
    import pdfplumber

    lines: list[str] = []
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        for page in pdf.pages:
            lines.extend((page.extract_text() or "").split("\n"))
    return read_extras_from_lines(lines)


def read_extras_from_lines(lines: list[str]) -> Extras:
    out = Extras()
    try:
        _holdings(lines, out)
        _transactions(lines, out)
    except (ValueError, InvalidOperation):
        out.unread += 1
    return out


def checks_for(extras: Extras) -> list[Check]:
    """One check per printed sub total: what was read must equal what the statement says."""
    sums: dict[str, int] = {}
    for r in extras.rows:
        sums[r.section] = sums.get(r.section, 0) + r.value_paise
    return [
        Check(name, printed, sums.get(name, 0))
        for name, printed in extras.printed.items()
        if name in ("Equities", "Mutual Funds", "Sovereign Gold Bonds")
    ]
