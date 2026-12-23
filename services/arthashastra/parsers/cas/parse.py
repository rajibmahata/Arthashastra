"""CAS (CAMS, KFintech, NSDL, CDSL) to instruments, holdings and investment transactions.

casparser reads the PDF; this module keeps only what the app needs and drops the rest: no
name, PAN, e-mail, address, phone, demat or client ID. A folio keeps its last 4 characters.
Units and NAV stay exact decimal strings and money is integer paise, never a float.
Everything is in memory: the PDF is opened by ``open_document`` (which handles the password
rule), so casparser itself never sees a password.
"""

from __future__ import annotations

import io
import re
from dataclasses import dataclass, field
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from arthashastra.parsers.cas import nsdl_text
from arthashastra.parsers.files import Document, FileError

_PAISE = Decimal(100)
# Only these are kept as "kind"; the rest of casparser's names become "other".
_TXN_KINDS = {
    "PURCHASE": "purchase",
    "PURCHASE_SIP": "sip",
    "REDEMPTION": "redemption",
    "SWITCH_IN": "switch_in",
    "SWITCH_IN_MERGER": "switch_in",
    "SWITCH_OUT": "switch_out",
    "SWITCH_OUT_MERGER": "switch_out",
    "DIVIDEND_PAYOUT": "dividend_payout",
    "DIVIDEND_REINVEST": "dividend_reinvest",
    "STT_TAX": "tax",
    "STAMP_DUTY_TAX": "tax",
    "TDS_TAX": "tax",
}


class CasError(Exception):
    """``code``: wrong-password, unreadable-cas or unsupported-cas. Never quotes the file."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass
class Instrument:
    key: str
    isin: str | None
    amfi: str | None
    name: str
    kind: str  # mutual_fund, equity, bond, nps


@dataclass
class Holding:
    instrument_key: str
    folio_last4: str | None
    units: str
    nav: str
    value_paise: int
    as_of: str | None


@dataclass
class InvTxn:
    instrument_key: str
    folio_last4: str | None
    date: str
    kind: str
    units: str | None
    amount_paise: int | None
    nav: str | None


@dataclass
class CasCheck:
    """One total the statement prints, against what was read. They must match to the paisa."""

    label: str
    printed_paise: int
    read_paise: int


@dataclass
class CasResult:
    source: str
    cas_type: str | None
    period_from: str
    period_to: str
    instruments: list[Instrument] = field(default_factory=list)
    holdings: list[Holding] = field(default_factory=list)
    transactions: list[InvTxn] = field(default_factory=list)
    warning_count: int = 0
    checks: list[CasCheck] = field(default_factory=list)


def paise(value: Decimal | None) -> int | None:
    return None if value is None else int((value * _PAISE).quantize(Decimal(1), ROUND_HALF_UP))


def _text(value: Decimal | None) -> str | None:
    return None if value is None else format(value.normalize(), "f")


def _last4(folio: str | None) -> str | None:
    cleaned = re.sub(r"[^A-Za-z0-9]", "", folio or "")
    return cleaned[-4:] if cleaned else None


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:60]


def _val(value: Any) -> str:
    """An enum member or its value, as text."""
    return str(getattr(value, "value", value))


def _day(value: Any) -> str:
    """A date as YYYY-MM-DD. Statements print 01-Jan-2026 or 2026-01-01; anything else stays."""
    if hasattr(value, "isoformat"):
        return str(value.isoformat())
    for pattern in ("%Y-%m-%d", "%d-%b-%Y", "%d/%m/%Y", "%d-%m-%Y"):
        try:
            return datetime.strptime(str(value), pattern).date().isoformat()
        except ValueError:
            continue
    return str(value)


def _add(result: CasResult, seen: dict[str, Instrument], inst: Instrument) -> str:
    if inst.key not in seen:
        seen[inst.key] = inst
        result.instruments.append(inst)
    return inst.key


def _from_rta(data: Any, result: CasResult) -> None:
    seen: dict[str, Instrument] = {}
    for folio in data.folios:
        last4 = _last4(folio.folio)
        for scheme in folio.schemes:
            key = scheme.isin or f"mf:{_slug(scheme.scheme)}"
            _add(
                result,
                seen,
                Instrument(key, scheme.isin, scheme.amfi, scheme.scheme, "mutual_fund"),
            )
            val = scheme.valuation
            result.holdings.append(
                Holding(key, last4, _text(scheme.close) or "0", _text(val.nav) or "0",
                        paise(val.value) or 0, _day(val.date))
            )  # fmt: skip
            for t in scheme.transactions:
                result.transactions.append(
                    InvTxn(key, last4, _day(t.date), _TXN_KINDS.get(_val(t.type), "other"),
                           _text(t.units), paise(t.amount), _text(t.nav))
                )  # fmt: skip


def _from_depository(data: Any, result: CasResult) -> None:
    seen: dict[str, Instrument] = {}
    as_of = result.period_to
    for account in data.accounts:
        for e in account.equities:
            key = e.isin
            _add(result, seen, Instrument(key, e.isin, None, e.name or e.isin, "equity"))
            result.holdings.append(
                Holding(
                    key,
                    None,
                    _text(e.num_shares) or "0",
                    _text(e.price) or "0",
                    paise(e.value) or 0,
                    as_of,
                )
            )
        for b in account.bonds:
            _add(result, seen, Instrument(b.isin, b.isin, None, b.name or b.isin, "bond"))
            result.holdings.append(
                Holding(
                    b.isin,
                    None,
                    _text(b.num_bonds) or "0",
                    _text(b.market_price) or "0",
                    paise(b.value) or 0,
                    as_of,
                )
            )
        for m in account.mutual_funds:
            _add(result, seen, Instrument(m.isin, m.isin, m.amfi, m.name or m.isin, "mutual_fund"))
            result.holdings.append(
                Holding(
                    m.isin,
                    _last4(m.folio),
                    _text(m.balance) or "0",
                    _text(m.nav) or "0",
                    paise(m.value) or 0,
                    as_of,
                )
            )
    if data.nps is not None:
        for s in data.nps.schemes:
            key = f"nps:{_slug(s.scheme)}"
            _add(result, seen, Instrument(key, None, None, s.scheme, "nps"))
            result.holdings.append(
                Holding(
                    key,
                    None,
                    _text(s.units) or "0",
                    _text(s.nav) or "0",
                    paise(s.value) or 0,
                    as_of,
                )
            )


_CHECK_LABELS = {
    "Equities": "Shares",
    "Mutual Funds": "Funds, ETFs and trusts in demat",
    "Sovereign Gold Bonds": "Gold bonds",
}


def _add_nsdl_extras(document: Document, result: CasResult) -> None:
    """Shares, ETFs, REITs, bonds and transactions that casparser leaves out of an NSDL CAS.

    A section is kept only when it adds up to the sub total printed in the statement; each
    comparison is returned as a check, and a mismatch counts as a warning."""
    extras = nsdl_text.read_extras(document.data)
    seen = {i.key: i for i in result.instruments}
    have = {(h.instrument_key, h.folio_last4) for h in result.holdings}
    for r in extras.rows:
        if (r.isin, None) in have:
            continue
        _add(result, seen, Instrument(r.isin, r.isin, None, r.name, r.kind))
        result.holdings.append(
            Holding(r.isin, None, _text(r.units) or "0", _text(r.price) or "0", r.value_paise,
                    result.period_to)
        )  # fmt: skip
    for t in extras.txns:
        if t.isin not in seen:
            continue
        result.transactions.append(
            InvTxn(t.isin, t.folio_last4, t.date, t.kind, _text(t.units),
                   t.amount_paise, _text(t.nav))
        )  # fmt: skip
    for c in nsdl_text.checks_for(extras):
        result.checks.append(
            CasCheck(_CHECK_LABELS.get(c.label, c.label), c.printed_paise, c.read_paise)
        )
    folios = extras.printed.get("Mutual Fund Folios")
    if folios is not None:
        read = sum(h.value_paise for h in result.holdings if h.folio_last4 is not None)
        result.checks.append(CasCheck("Mutual fund folios", folios, read))
    result.warning_count += extras.unread + sum(
        1 for c in result.checks if c.printed_paise != c.read_paise
    )


def _one_per_holding(holdings: list[Holding]) -> list[Holding]:
    """The same share in two demat accounts is one holding of both: the app keeps one row per
    share and folio, so the second would otherwise take the place of the first."""
    out: dict[tuple[str, str | None], Holding] = {}
    for h in holdings:
        key = (h.instrument_key, h.folio_last4)
        have = out.get(key)
        if have is None:
            out[key] = h
            continue
        have.units = _text(Decimal(have.units) + Decimal(h.units)) or "0"
        have.value_paise += h.value_paise
    return list(out.values())


def parse_cas(document: Document) -> CasResult:
    """Read a CAS held in memory. The PDF must already be opened (no password)."""
    if document.kind != "pdf":
        raise CasError("unsupported-cas")
    import casparser  # type: ignore[import-untyped]
    from casparser.exceptions import (  # type: ignore[import-untyped]
        IncorrectPasswordError,
        ParserException,
    )

    try:
        data = casparser.read_cas_pdf(io.BytesIO(document.data), "")
    except IncorrectPasswordError:
        raise CasError("wrong-password") from None
    except (ParserException, ValueError, KeyError, TypeError, OSError):
        raise CasError("unreadable-cas") from None
    result = CasResult(
        source=_val(data.file_type),
        cas_type=_val(data.cas_type) if hasattr(data, "cas_type") else None,
        period_from=_day(data.statement_period.from_),
        period_to=_day(data.statement_period.to),
        warning_count=len(data.parse_warnings),
    )
    if hasattr(data, "folios"):
        _from_rta(data, result)
    else:
        _from_depository(data, result)
        try:
            _add_nsdl_extras(document, result)
        except Exception:
            result.warning_count += 1
    result.holdings = _one_per_holding(result.holdings)
    if not result.holdings and not result.transactions:
        raise CasError("unreadable-cas")
    return result


__all__ = ["CasCheck", "CasError", "CasResult", "FileError", "parse_cas"]
