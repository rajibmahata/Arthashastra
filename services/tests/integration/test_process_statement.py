"""/process/statement: AC3.1 to AC3.3 and AC-P1 for uploads."""

from __future__ import annotations

import logging
import tempfile
from pathlib import Path
from typing import Any

import httpx
import psycopg
import pytest

from arthashastra.config import Settings

from ..statements import as_csv, as_pdf, as_xlsx
from .conftest import AppUser, Clock, bearer, login

pytestmark = pytest.mark.integration
# ruff: noqa: ASYNC240, S608
API = "/api/v1"
PASSWORD = "made up pass 1"


async def _post(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    data: bytes,
    name: str,
    **form: str,
) -> httpx.Response:
    return await client.post(
        f"{API}/process/statement",
        files={"file": (name, data)},
        data={"password_protected": "false", **form},
        headers=headers,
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


async def _headers(client: httpx.AsyncClient, user: AppUser, clock: Clock) -> dict[str, str]:
    return bearer(await login(client, user, clock))


async def test_statement_formats_equivalent(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    """AC3.3: CSV, XLSX and PDF give the same lines."""
    h = await _headers(client, user, clock)
    out = [
        (await _post(client, h, data, name)).json()
        for data, name in ((as_csv(), "a.csv"), (as_xlsx(), "a.xlsx"), (as_pdf(), "a.pdf"))
    ]
    # the account hint is read from the header text, which the test PDF does not have
    body = [{k: v for k, v in o.items() if k != "account_hint"} for o in out]
    assert body[0] == body[1] == body[2]
    assert (
        out[0]["account_hint"]
        == out[1]["account_hint"]
        == {"bank": None, "last4": "1234", "kind": "bank"}
    )
    first = out[0]["lines"][0]
    assert first["amount_paise"] == 25000 and first["direction"] == "debit"
    assert first["mode"] == "upi" and first["counterparty_raw"] == "SWIGGY"
    assert (out[0]["period_from"], out[0]["period_to"]) == ("2026-12-01", "2026-12-03")


async def test_password_protected_pdf_and_xlsx(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    """AC3.1 (reading part): a locked file opens with the password."""
    h = await _headers(client, user, clock)
    plain = (await _post(client, h, as_csv(), "a.csv")).json()
    for data, name in (
        (as_pdf(password=PASSWORD), "a.pdf"),
        (as_xlsx(password=PASSWORD), "a.xlsx"),
    ):
        r = await _post(client, h, data, name, password_protected="true", password=PASSWORD)
        assert r.status_code == 200, r.text
        assert {k: v for k, v in r.json().items() if k != "account_hint"} == {
            k: v for k, v in plain.items() if k != "account_hint"
        }


async def test_wrong_and_missing_password(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    """AC3.2."""
    h = await _headers(client, user, clock)
    locked = as_pdf(password=PASSWORD)
    wrong = await _post(client, h, locked, "a.pdf", password_protected="true", password="nope")
    assert wrong.status_code == 422 and "wrong-password" in wrong.json()["type"]
    missing = await _post(client, h, locked, "a.pdf")
    assert missing.status_code == 422 and "password-required" in missing.json()["type"]
    assert "nope" not in wrong.text
    no_password = await _post(client, h, locked, "a.pdf", password_protected="true")
    assert no_password.status_code == 422
    stray = await _post(client, h, as_csv(), "a.csv", password="x")
    assert stray.status_code == 422


async def test_unreadable_statement_is_refused_whole(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    h = await _headers(client, user, clock)
    r = await _post(client, h, b"just some text\nwithout columns\n", "a.csv")
    assert r.status_code == 422 and "unreadable-statement" in r.json()["type"]


async def test_upload_needs_sign_in(client: httpx.AsyncClient) -> None:
    r = await client.post(
        f"{API}/process/statement",
        files={"file": ("a.csv", as_csv())},
        data={"password_protected": "false"},
    )
    assert r.status_code == 401


async def test_statement_endpoint_stateless(
    client: httpx.AsyncClient,
    user: AppUser,
    clock: Clock,
    settings: Settings,
    caplog: pytest.LogCaptureFixture,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """AC3.1 and AC-P1: no new rows, no temp files, no password, narration or amount in logs."""
    h = await _headers(client, user, clock)
    caplog.set_level(logging.DEBUG)
    temp = Path(tempfile.gettempdir())
    before_files = {p.name for p in temp.iterdir()}
    capsys.readouterr()
    before_rows = _counts(settings.conninfo)
    big: list[list[str]] = [
        ["01/12/2026", f"UPI/SECRETSHOP{n}", "", "1.00", "", f"{1000 - n - 1}.00"]
        for n in range(60)
    ]
    uploads: list[tuple[bytes, str, dict[str, Any]]] = [
        (as_pdf(password=PASSWORD), "a.pdf", {"password_protected": "true", "password": PASSWORD}),
        (as_pdf(big), "big.pdf", {}),
        (as_csv(), "a.csv", {}),
    ]
    for data, name, form in uploads:
        assert (await _post(client, h, data, name, **form)).status_code == 200
    wrong = await _post(
        client,
        h,
        as_pdf(password=PASSWORD),
        "a.pdf",
        password_protected="true",
        password="bad pw 9",
    )
    assert wrong.status_code == 422
    assert _counts(settings.conninfo) == before_rows
    assert {p.name for p in temp.iterdir()} - before_files == set()
    seen = capsys.readouterr()
    text = seen.out + seen.err + caplog.text
    for needle in (PASSWORD, "bad pw 9", "SWIGGY", "SECRETSHOP", "SALARY", "633512345678"):
        assert needle not in text
