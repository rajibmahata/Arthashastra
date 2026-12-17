"""/process/sms: parsing, filtering, and AC-P1 (test_process_endpoints_stateless)."""

from __future__ import annotations

import json
import logging
import tempfile
from pathlib import Path
from typing import Any

import httpx
import psycopg
import pytest

from arthashastra.config import Settings

from .conftest import AppUser, Clock, bearer, login

pytestmark = pytest.mark.integration
# ruff: noqa: ASYNC240
API = "/api/v1"
FIXTURES = Path(__file__).parents[3] / "fixtures" / "sms"


def _fixtures() -> list[dict[str, Any]]:
    out = []
    for path in sorted(FIXTURES.glob("*/*.txt")):
        sender, _, body = path.read_text(encoding="utf-8").partition("\n")
        case = json.loads(path.with_suffix(".json").read_text(encoding="utf-8"))
        out.append(
            {
                "sender": sender,
                "body": body.strip(),
                "received_at": case["received_at"],
                "case": case,
            }
        )
    return out


def _messages(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [{k: m[k] for k in ("sender", "body", "received_at")} for m in items]


def _row_counts(conninfo: str) -> dict[str, int]:
    with psycopg.connect(conninfo) as c:
        tables = [
            t
            for (t,) in c.execute(
                "SELECT table_name FROM information_schema.tables WHERE table_schema='public'"
            )
        ]
        return {t: c.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0] for t in tables}  # noqa: S608


async def test_process_sms_matches_the_golden_fixtures(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    headers = bearer(await login(client, user, clock))
    items = _fixtures()
    r = await client.post(
        f"{API}/process/sms", json={"messages": _messages(items)}, headers=headers
    )
    assert r.status_code == 200, r.text
    results = r.json()["results"]
    assert [x["index"] for x in results] == list(range(len(items)))
    for item, result in zip(items, results, strict=True):
        case = item["case"]
        if "ignored" in case:
            assert (result["status"], result["reason"]) == ("ignored", case["ignored"])
            continue
        assert result["status"] == "parsed", result
        txn = result["transaction"]
        for key, value in case["expected"].items():
            if key == "occurred_at":
                continue
            assert sorted(txn[key]) == sorted(value) if key == "codes" else txn[key] == value


async def test_filtered_and_failed_messages(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    """AC5.3 server side: unparseable gives a reason code; personal and OTP messages are refused."""
    headers = bearer(await login(client, user, clock))
    at = "2026-12-01T10:15:30+05:30"
    body = {
        "messages": [
            {"sender": "VM-HDFCBK", "body": "Dear customer visit our branch", "received_at": at},
            {
                "sender": "+919812345678",
                "body": "Rs 500 debited from A/c XX1234",
                "received_at": at,
            },
            {
                "sender": "VM-HDFCBK",
                "body": "123456 is your OTP for a Rs 500 payment. Do not share it",
                "received_at": at,
            },
        ]
    }
    r = await client.post(f"{API}/process/sms", json=body, headers=headers)
    out = [(x["status"], x["reason"]) for x in r.json()["results"]]
    assert out == [("failed", "no_direction"), ("filtered", "not_bank"), ("filtered", "otp")]


async def test_scam_messages_are_refused_even_from_a_bank_sender(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    """Second line of defence: an old or faulty companion app cannot get a scam recorded."""
    headers = bearer(await login(client, user, clock))
    at = "2026-12-01T10:15:30+05:30"
    scam = (
        "Rs.49,999.00 debited from A/c XX1234 (Ref 123456789012). "
        "If not you click http://bit.ly/x1 to cancel"
    )
    real = "Rs 500.00 debited from A/c XX1234 on 01-12-26 to VPA shop@ybl (UPI Ref 412345678901)."
    body = {
        "messages": [
            {"sender": "VM-HDFCBK", "body": scam, "received_at": at},
            {"sender": "VM-HDFCBK", "body": real, "received_at": at},
        ]
    }
    r = await client.post(f"{API}/process/sms", json=body, headers=headers)
    out = [(x["status"], x["reason"]) for x in r.json()["results"]]
    assert out[0] == ("filtered", "scam")
    assert out[1][0] == "parsed"


@pytest.mark.parametrize("count", [0, 501])
async def test_batch_size_is_limited(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, count: int
) -> None:
    headers = bearer(await login(client, user, clock))
    one = {"sender": "VM-HDFCBK", "body": "x", "received_at": "2026-12-01T10:15:30+05:30"}
    r = await client.post(f"{API}/process/sms", json={"messages": [one] * count}, headers=headers)
    assert r.status_code == 422


async def test_process_endpoints_stateless(
    client: httpx.AsyncClient,
    user: AppUser,
    clock: Clock,
    settings: Settings,
    caplog: pytest.LogCaptureFixture,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """AC-P1: no new rows, no temp files, and no input text, amount or payee in logs."""
    headers = bearer(await login(client, user, clock))
    caplog.set_level(logging.DEBUG)
    items = _fixtures()
    temp = Path(tempfile.gettempdir())
    files_before = {p.name for p in temp.iterdir()}
    capsys.readouterr()
    rows_before = _row_counts(settings.conninfo)
    for _ in range(2):
        r = await client.post(
            f"{API}/process/sms", json={"messages": _messages(items)}, headers=headers
        )
        assert r.status_code == 200
    assert _row_counts(settings.conninfo) == rows_before
    assert {p.name for p in temp.iterdir()} - files_before == set()
    seen = capsys.readouterr()
    text = seen.out + seen.err + caplog.text
    for item in items[:10]:
        assert item["body"] not in text
    payees = {
        x["transaction"]["counterparty_raw"]
        for x in r.json()["results"]
        if x["transaction"] and x["transaction"]["counterparty_raw"]
    }
    assert payees
    assert all(name not in text for name in payees)
