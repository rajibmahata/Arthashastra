"""/process/cas and /process/excel: AC10.1, AC10.2 (mapping only), AC10.4 (read side), AC-P1."""

from __future__ import annotations

import io
import json
import logging
import tempfile
from pathlib import Path
from typing import Any

import casparser
import httpx
import openpyxl
import psycopg
import pytest
from casparser.types import CASData, NSDLCASData

from arthashastra.config import Settings

from ..statements import as_pdf
from .conftest import AppUser, Clock, bearer, login

pytestmark = pytest.mark.integration
# ruff: noqa: ASYNC240, S608
API = "/api/v1"
PAN = "ABCDE1234F"
HOLDER = "Asha Verma"
FUND = "Secret Growth Fund Direct"


def _txn(
    date: str, kind: str, amount: str | None, units: str | None, nav: str | None
) -> dict[str, Any]:
    return {
        "date": date,
        "description": "x",
        "amount": amount,
        "units": units,
        "nav": nav,
        "balance": "0",
        "type": kind,
    }


def cams() -> CASData:
    return CASData.model_validate(
        {
            "statement_period": {"from": "01-Jan-2026", "to": "15-Dec-2026"},
            "investor_info": {
                "name": HOLDER,
                "email": "a@b.in",
                "address": "12 Road",
                "mobile": "9876543210",
            },
            "cas_type": "DETAILED",
            "file_type": "CAMS",
            "folios": [
                {
                    "folio": "12345678/90",
                    "amc": "Some AMC",
                    "PAN": PAN,
                    "schemes": [
                        {
                            "scheme": FUND,
                            "rta_code": "X1",
                            "rta": "CAMS",
                            "isin": "INF000A01AB1",
                            "amfi": "119551",
                            "open": "0",
                            "close": "152.4560",
                            "close_calculated": "152.4560",
                            "valuation": {
                                "date": "2026-12-15",
                                "nav": "98.1234",
                                "value": "14959.35",
                            },
                            "transactions": [
                                _txn("2026-11-05", "PURCHASE_SIP", "5000.00", "51.2345", "97.5900"),
                                _txn("2026-12-05", "PURCHASE_SIP", "5000.00", "50.9000", "98.2300"),
                                _txn("2026-12-06", "STAMP_DUTY_TAX", "0.25", None, None),
                            ],
                        }
                    ],
                }
            ],
        }
    )


def demat() -> NSDLCASData:
    return NSDLCASData.model_validate(
        {
            "statement_period": {"from": "01-Dec-2026", "to": "31-Dec-2026"},
            "investor_info": {
                "name": HOLDER,
                "email": "a@b.in",
                "address": "12 Road",
                "mobile": "9876543210",
            },
            "file_type": "NSDL",
            "accounts": [
                {
                    "name": "Demat",
                    "type": "NSDL",
                    "dp_id": "IN300000",
                    "client_id": "12345678",
                    "folios": 1,
                    "balance": "1000",
                    "owners": [{"name": HOLDER, "PAN": PAN}],
                    "equities": [
                        {
                            "name": "Some Ltd",
                            "isin": "INE000A01010",
                            "num_shares": "10",
                            "price": "250.50",
                            "value": "2505.00",
                        }
                    ],
                    "mutual_funds": [],
                }
            ],
            "nps": {
                "pran": "xxxx",
                "value": "5000",
                "schemes": [
                    {"scheme": "NPS E Tier I", "units": "10.5", "nav": "50", "value": "525"}
                ],
            },
        }
    )


def _counts(conninfo: str) -> dict[str, int]:
    with psycopg.connect(conninfo) as c:
        tables = [
            t
            for (t,) in c.execute(
                "SELECT table_name FROM information_schema.tables WHERE table_schema='public'"
            )
        ]
        return {t: c.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0] for t in tables}  # type: ignore[index]


async def _post(
    client: httpx.AsyncClient, h: dict[str, str], path: str, data: bytes, name: str, **form: str
) -> httpx.Response:
    return await client.post(
        f"{API}/process/{path}",
        files={"file": (name, data)},
        data={"password_protected": "false", **form},
        headers=h,
    )


@pytest.fixture
async def h(client: httpx.AsyncClient, user: AppUser, clock: Clock) -> dict[str, str]:
    return bearer(await login(client, user, clock))


async def test_cas_cams_gives_holdings_without_personal_data(
    client: httpx.AsyncClient, h: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """AC10.1 (mapping of the parser output; a real CAMS sample is still needed)."""
    monkeypatch.setattr(casparser, "read_cas_pdf", lambda *_a, **_k: cams())
    r = await _post(client, h, "cas", as_pdf(), "cas.pdf")
    assert r.status_code == 200, r.text
    out = r.json()
    assert (out["source"], out["cas_type"]) == ("CAMS", "DETAILED")
    assert (out["period_from"], out["period_to"]) == ("2026-01-01", "2026-12-15")
    assert out["instruments"] == [
        {
            "key": "INF000A01AB1",
            "isin": "INF000A01AB1",
            "amfi": "119551",
            "name": FUND,
            "kind": "mutual_fund",
        }
    ]
    assert out["holdings"] == [
        {
            "instrument_key": "INF000A01AB1",
            "folio_last4": "7890",
            "units": "152.456",
            "nav": "98.1234",
            "value_paise": 1495935,
            "as_of": "2026-12-15",
        }
    ]
    kinds = [(t["kind"], t["amount_paise"], t["units"]) for t in out["transactions"]]
    assert kinds == [("sip", 500000, "51.2345"), ("sip", 500000, "50.9"), ("tax", 25, None)]
    for secret in (PAN, HOLDER, "9876543210", "a@b.in", "12 Road", "12345678/90"):
        assert secret not in r.text


async def test_cas_demat_gives_holdings(
    client: httpx.AsyncClient, h: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """AC10.2 (mapping)."""
    monkeypatch.setattr(casparser, "read_cas_pdf", lambda *_a, **_k: demat())
    r = await _post(client, h, "cas", as_pdf(), "cas.pdf")
    assert r.status_code == 200, r.text
    out = r.json()
    assert {(i["kind"], i["key"]) for i in out["instruments"]} == {
        ("equity", "INE000A01010"),
        ("nps", "nps:nps-e-tier-i"),
    }
    values = {x["instrument_key"]: x["value_paise"] for x in out["holdings"]}
    assert values == {"INE000A01010": 250500, "nps:nps-e-tier-i": 52500}
    assert out["transactions"] == []
    for secret in (PAN, HOLDER, "IN300000", "12345678"):
        assert secret not in r.text


async def test_cas_password_rules(
    client: httpx.AsyncClient, h: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(casparser, "read_cas_pdf", lambda *_a, **_k: cams())
    locked = as_pdf(password="pan pass 1")
    ok = await _post(
        client, h, "cas", locked, "cas.pdf", password_protected="true", password="pan pass 1"
    )
    assert ok.status_code == 200
    wrong = await _post(
        client, h, "cas", locked, "cas.pdf", password_protected="true", password="nope"
    )
    assert wrong.status_code == 422 and "wrong-password" in wrong.json()["type"]
    missing = await _post(client, h, "cas", locked, "cas.pdf")
    assert missing.status_code == 422 and "password-required" in missing.json()["type"]
    assert (await _post(client, h, "cas", as_pdf(), "cas.pdf", password="x")).status_code == 422


async def test_a_pdf_that_is_not_a_cas_is_refused(
    client: httpx.AsyncClient, h: dict[str, str]
) -> None:
    r = await _post(client, h, "cas", as_pdf(), "cas.pdf")
    assert r.status_code == 422 and "unreadable-cas" in r.json()["type"]
    csv = await _post(client, h, "cas", b"a,b\n1,2\n", "cas.csv")
    assert csv.status_code == 422


def tracker() -> bytes:
    book = openpyxl.Workbook()
    sheet = book.active
    assert sheet is not None
    sheet.title = "Assets"
    sheet.append(["My assets"])
    sheet.append(["Particulars", "Type", "Current Value", "Maturity Date", "Next Premium Due"])
    sheet.append(["HDFC FD 2028", "Fixed Deposit", 250000, "15-03-2028", None])
    sheet.append(["PPF Account", "PPF", "1,45,000.50", None, None])
    sheet.append(["LIC Jeevan", "Insurance", 0, None, "2027-02-10"])
    sheet.append(["Gold coins", None, "Rs 60,000", None, None])
    sheet.append(["Broken row", "x", "many", None, None])
    sheet.append(["Total", None, 455000.5, None, None])
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


async def test_excel_proposal_then_import_with_mapping(
    client: httpx.AsyncClient, h: dict[str, str]
) -> None:
    """AC10.4 (read side): the proposal, then rows with the confirmed mapping."""
    first = await _post(client, h, "excel", tracker(), "t.xlsx")
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["sheets"] == [
        {
            "name": "Assets",
            "header_row": 2,
            "columns": [
                "Particulars",
                "Type",
                "Current Value",
                "Maturity Date",
                "Next Premium Due",
            ],
        }
    ]
    proposed = body["proposed"]
    assert proposed["columns"] == {
        "value": "Current Value",
        "maturity_on": "Maturity Date",
        "premium_due_on": "Next Premium Due",
        "kind": "Type",
        "name": "Particulars",
    }
    second = await _post(client, h, "excel", tracker(), "t.xlsx", mapping=json.dumps(proposed))
    assert second.status_code == 200, second.text
    out = second.json()
    got = [
        (a["name"], a["kind"], a["value_paise"], a["maturity_on"], a["premium_due_on"])
        for a in out["assets"]
    ]
    assert got == [
        ("HDFC FD 2028", "fd", 25000000, "2028-03-15", None),
        ("PPF Account", "ppf", 14500050, None, None),
        ("LIC Jeevan", "insurance", 0, None, "2027-02-10"),
        ("Gold coins", "gold", 6000000, None, None),
    ]
    assert out["skipped"] == 1


async def test_excel_mapping_errors(client: httpx.AsyncClient, h: dict[str, str]) -> None:
    bad = {
        "sheet": "Assets",
        "header_row": 2,
        "columns": {"name": "Particulars", "value": "No Such Column"},
    }
    r = await _post(client, h, "excel", tracker(), "t.xlsx", mapping=json.dumps(bad))
    assert r.status_code == 422 and "missing-column" in r.text
    assert (
        await _post(client, h, "excel", tracker(), "t.xlsx", mapping="not json")
    ).status_code == 422
    # The sheet was given another name since: the same columns are still the same tracker (CR-063).
    renamed = {**bad, "sheet": "Nope", "columns": {"name": "Particulars", "value": "Current Value"}}
    assert (
        await _post(client, h, "excel", tracker(), "t.xlsx", mapping=json.dumps(renamed))
    ).status_code == 200
    assert (await _post(client, h, "excel", as_pdf(), "t.pdf")).status_code == 422


async def test_investment_endpoints_stateless(
    client: httpx.AsyncClient,
    h: dict[str, str],
    settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """AC-P1 for /process/cas and /process/excel."""
    monkeypatch.setattr(casparser, "read_cas_pdf", lambda *_a, **_k: cams())
    caplog.set_level(logging.DEBUG)
    temp = Path(tempfile.gettempdir())
    before_files = {p.name for p in temp.iterdir()}
    capsys.readouterr()
    before = _counts(settings.conninfo)
    locked = as_pdf(password="pan pass 1")
    assert (
        await _post(
            client, h, "cas", locked, "c.pdf", password_protected="true", password="pan pass 1"
        )
    ).status_code == 200
    assert (await _post(client, h, "excel", tracker(), "t.xlsx")).status_code == 200
    assert _counts(settings.conninfo) == before
    assert {p.name for p in temp.iterdir()} - before_files == set()
    seen = capsys.readouterr()
    text = seen.out + seen.err + caplog.text
    for needle in ("pan pass 1", FUND, "HDFC FD 2028", "PPF Account", "152.456"):
        assert needle not in text
