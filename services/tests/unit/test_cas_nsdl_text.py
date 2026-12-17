"""NSDL CAS sections that casparser leaves out: demat shares, ETFs, REITs, bonds, transactions.

All names, ISINs and numbers are made up. The line shapes (including the letter-tripled
"Sub Total" that a bilingual statement prints) follow a real statement.
"""

# ruff: noqa: E501  (statement lines are printed on one line)

from __future__ import annotations

from decimal import Decimal

import pytest

from arthashastra.parsers.cas import nsdl_text
from arthashastra.parsers.cas import parse as cas_parse
from arthashastra.parsers.cas.parse import CasResult, Holding, Instrument
from arthashastra.parsers.files import Document

HOLDINGS = """\
Consolidated Account Statement
Equities (E)
ISIN
INE111A01011
ACME STEEL LIMITED 10.00 12 250.50 3,006.00
ACMESTEEL.NSE
INE222B01022
BETA FOODS LIMITED 2.00 3 1,100.25 3,300.75
BETA.NSE
S SSu uub bb T TT ooo tattaa lll 6,306.75
Mutual Funds (M)
INF333C01033 GAMMA GOLD ETF 40.000 90.10 3,604.00
INF444D01044 DELTA DEFENCE FUND-REGULAR PLAN-GROWTH 1,000.500 25.00 25,012.50
INE555E25011 EPSILON OFFICE PARKS REIT 3 400.00 1,200.00
Sub Total 29,816.50
Sovereign Gold Bonds (SGB)
IN0020220000 CENTRAL GOVERNMENT 2.50 14-Mar-2031 5 5,000.00 12,000.00 60,000.00
Government of India - SGB 2021-22
SERIES I
IN0020210000 2.50 25-May-2029 4 4,000.00 11,000.00 44,000.00
SERIES II
Sub Total 1,04,000.00
Mutual Fund Folios (F)
Sub Total 1,000.00
"""

FOLIOS = """\
ISIN : INF666F01066 - ZETA Mutual Fund - Scheme Name : D1G - ZETA Balanced Fund - Direct Growth Folio-no - 7654321
Opening Balance 1,000.000
05-Nov-2026 Purchase - Systematic-Normal - Instalment 3/12 1,999.50 0.50 20.0000 20.0000 99.975
Closing Balance 1,099.975
ISIN : INF777G01077 - ZETA Mutual Fund - Scheme Name : D2G - ZETA Tax Saver Fund - Direct Plan -
Folio-no - 7654321
Growth
Opening Balance 100.000
03-Nov-2026 Redemption - Normal 500.00 10.0000 10.0000 50.000
Closing Balance 50.000
"""

DEMAT = """\
ISIN : INF444D01044 - DELTA DEFENCE FUND-REGULAR PLAN-GROWTH
Beneficiary
17-Nov-2026 1234565590 ACCOUNT, MUTUAL FUND- Standing Instruction to receive credit 5,000.000 0.000 50.000 5,050.000
SUBSCRIPTION / 2627155
ISIN : INF333C01033 - GAMMA GOLD ETF
Beneficiary
02-Nov-2026 1234563966 By Incme Distrbn-cum-Cap Wthdrwl-Reinvt Issuer Instruction (Corporate Action) 0.100 0.000 0.001 0.101
"""


def test_reads_shares_trusts_and_bonds_and_each_section_adds_up() -> None:
    out = nsdl_text.read_extras_from_lines(HOLDINGS.split("\n"))
    by_isin = {r.isin: r for r in out.rows}
    assert len(out.rows) == 7
    assert by_isin["INE111A01011"].kind == "equity"
    assert by_isin["INE111A01011"].units == Decimal(12)
    assert by_isin["INE111A01011"].value_paise == 300600
    assert by_isin["INF333C01033"].kind == "mutual_fund"
    assert by_isin["INE555E25011"].kind == "equity"  # a REIT is bought and sold like a share
    assert by_isin["IN0020220000"].kind == "bond"
    assert by_isin["IN0020220000"].units == Decimal(5)
    assert by_isin["IN0020220000"].price == Decimal("12000.00")
    assert "SGB 2021-22" in by_isin["IN0020220000"].name
    checks = {c.label: c for c in nsdl_text.checks_for(out)}
    assert set(checks) == {"Equities", "Mutual Funds", "Sovereign Gold Bonds"}
    assert all(c.ok for c in checks.values())
    assert checks["Equities"].printed_paise == 630675


def test_a_section_that_does_not_add_up_fails_its_check() -> None:
    wrong = HOLDINGS.replace(
        "INE222B01022\nBETA FOODS LIMITED 2.00 3 1,100.25 3,300.75\nBETA.NSE\n", ""
    )
    out = nsdl_text.read_extras_from_lines(wrong.split("\n"))
    equities = next(c for c in nsdl_text.checks_for(out) if c.label == "Equities")
    assert not equities.ok
    assert equities.read_paise == 300600
    assert equities.printed_paise == 630675


def test_folio_transactions_use_the_bank_amount_and_balance_check_passes() -> None:
    out = nsdl_text.read_extras_from_lines(FOLIOS.split("\n"))
    sip, redeem = out.txns
    assert (sip.isin, sip.folio_last4, sip.date, sip.kind) == (
        "INF666F01066",
        "4321",
        "2026-11-05",
        "sip",
    )
    assert sip.units == Decimal("99.975")
    assert sip.amount_paise == 200000  # 1,999.50 + 0.50 stamp duty: what left the bank
    assert sip.nav == Decimal("20.0000")
    assert redeem.kind == "redemption"
    assert redeem.amount_paise == 50000
    assert out.unread == 0


def test_a_balance_that_does_not_add_up_is_counted() -> None:
    out = nsdl_text.read_extras_from_lines(FOLIOS.replace("1,099.975", "1,999.000").split("\n"))
    assert out.unread == 1


def test_demat_credits_and_reinvested_income() -> None:
    out = nsdl_text.read_extras_from_lines(DEMAT.split("\n"))
    credit, income = out.txns
    assert (credit.isin, credit.folio_last4, credit.kind, credit.units) == (
        "INF444D01044",
        None,
        "sip",
        Decimal("50.000"),
    )
    assert credit.amount_paise is None
    assert income.kind == "dividend_reinvest"
    assert out.unread == 0


def test_order_numbers_and_identity_lines_are_not_kept() -> None:
    text = "ASHA TEST (PAN: AAAAA0000A)\nDP ID : IN300000 Client ID: 12345678\n" + DEMAT
    out = nsdl_text.read_extras_from_lines(text.split("\n"))
    dump = repr(out)
    assert "1234565590" not in dump
    assert "AAAAA0000A" not in dump
    assert "12345678" not in dump


def _result() -> CasResult:
    r = CasResult("NSDL", None, "2026-11-01", "2026-11-30")
    r.instruments.append(Instrument("INF666F01066", "INF666F01066", None, "ZETA", "mutual_fund"))
    r.holdings.append(Holding("INF666F01066", "4321", "10", "1", 100000, "2026-11-30"))
    return r


def test_extras_are_merged_and_checked(monkeypatch: pytest.MonkeyPatch) -> None:
    lines = (HOLDINGS + FOLIOS + DEMAT).split("\n")
    monkeypatch.setattr(
        nsdl_text, "read_extras", lambda _data: nsdl_text.read_extras_from_lines(lines)
    )
    result = _result()
    cas_parse._add_nsdl_extras(Document("pdf", b""), result)
    assert len(result.holdings) == 1 + 7  # the folio casparser found, plus the 7 demat rows
    assert sum(1 for h in result.holdings if h.instrument_key == "INE111A01011") == 1
    labels = {c.label: c for c in result.checks}
    assert labels["Shares"].printed_paise == labels["Shares"].read_paise == 630675
    assert labels["Gold bonds"].printed_paise == labels["Gold bonds"].read_paise
    # The folio holdings in this made-up result (1,000.00) match the printed folio sub total.
    assert labels["Mutual fund folios"].printed_paise == labels["Mutual fund folios"].read_paise
    assert any(t.kind == "sip" and t.folio_last4 == "4321" for t in result.transactions)


def test_a_read_failure_leaves_what_casparser_found(monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(_data: bytes) -> nsdl_text.Extras:
        raise RuntimeError("unreadable")

    monkeypatch.setattr(nsdl_text, "read_extras", boom)
    result = _result()
    with pytest.raises(RuntimeError):
        cas_parse._add_nsdl_extras(Document("pdf", b""), result)
    assert len(result.holdings) == 1  # nothing half-added; parse_cas turns this into one warning
