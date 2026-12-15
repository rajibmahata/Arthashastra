"""Statement upload and reconcile (AC3.1, AC3.2, AC3.4, AC8.2, plan M5)."""

from __future__ import annotations

import logging
import tempfile
import uuid
from typing import Any

import httpx
import pytest

from ..statements import ROWS, as_csv, as_pdf, as_xlsx
from .conftest import AppUser, Clock, UserFactory, bearer, login
from .ingesting import Phone, register
from .queueing import Queue, queue
from .test_parse_dedup import add_account, send, sms

__all__ = ["queue"]
pytestmark = pytest.mark.integration

URL = "/api/v1/uploads/statement"
PASSWORD = "made up pass 1"


@pytest.fixture
async def phone(client: httpx.AsyncClient, user: AppUser, clock: Clock) -> Phone:
    return await register(client, user, clock)


@pytest.fixture
async def account(client: httpx.AsyncClient, phone: Phone) -> uuid.UUID:
    return await add_account(client, phone)


async def upload(
    client: httpx.AsyncClient,
    phone: Phone,
    account: uuid.UUID,
    data: bytes,
    *,
    password: str | None = None,
    protected: bool | None = None,
) -> httpx.Response:
    form = {
        "account_id": str(account),
        "password_protected": str(password is not None if protected is None else protected).lower(),
    }
    if password is not None:
        form["password"] = password
    return await client.post(
        URL,
        data=form,
        files={"file": ("statement-XX1234.pdf", data)},
        headers=bearer(phone.access),
    )


def stored(queue: Queue, user_id: uuid.UUID) -> tuple[int, int, int]:
    """(uploads, raw events, transactions) of the user."""
    return tuple(  # type: ignore[return-value]
        queue.one(f"SELECT count(*) FROM {table} WHERE user_id = %s", user_id)  # noqa: S608
        for table in ("uploads", "raw_events", "transactions")
    )


async def test_statement_password_not_persisted(
    client: httpx.AsyncClient,
    phone: Phone,
    account: uuid.UUID,
    queue: Queue,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """AC3.1: every line is read; the password is nowhere; nothing reaches the disk."""

    def on_disk(*_: Any) -> None:
        raise AssertionError("the upload was written to disk")

    monkeypatch.setattr(tempfile.SpooledTemporaryFile, "rollover", on_disk)
    caplog.set_level(logging.DEBUG)
    # over the 1 MB at which the web framework writes a file to disk by default
    data = as_pdf(password=PASSWORD) + b"\n%" + b"0" * 2_000_000
    r = await upload(client, phone, account, data, password=PASSWORD)
    assert r.status_code == 202, r.text
    assert r.json()["status"] == "done"
    assert (r.json()["parsed_count"], r.json()["new_count"]) == (4, 4)
    await queue.work()
    assert stored(queue, phone.user.id) == (1, 4, 4)
    output = capsys.readouterr()
    dump = "".join(
        str(queue.sql(f"SELECT * FROM {table}"))  # noqa: S608
        for table in ("uploads", "raw_events", "transactions", "audit_log", "procrastinate_jobs")
    )
    for text in (output.out, output.err, caplog.text, dump):
        assert PASSWORD not in text and "SWIGGY" not in text

    got = await client.get(f"/api/v1/uploads/{r.json()['id']}", headers=bearer(phone.access))
    assert got.json() == {k: v for k, v in r.json().items() if k != "new_count"}


@pytest.mark.parametrize("build", [as_pdf, as_xlsx])
async def test_statement_wrong_password(
    client: httpx.AsyncClient,
    phone: Phone,
    account: uuid.UUID,
    queue: Queue,
    build: Any,
) -> None:
    """AC3.2: a clear error and nothing stored."""
    r = await upload(client, phone, account, build(password=PASSWORD), password="guess")
    assert r.status_code == 422
    assert r.json()["type"] == "urn:arthashastra:problem:wrong-password"
    assert "guess" not in r.text
    assert stored(queue, phone.user.id) == (0, 0, 0)


async def test_statement_password_choice(
    client: httpx.AsyncClient, phone: Phone, account: uuid.UUID, queue: Queue
) -> None:
    """AC3.4: a password is asked only when the user says the file is protected."""
    r = await upload(client, phone, account, as_pdf(password=PASSWORD))
    assert r.json()["type"] == "urn:arthashastra:problem:password-required", r.text
    r = await upload(client, phone, account, as_pdf(), protected=True)
    assert r.status_code == 422  # said protected, gave none
    r = await upload(client, phone, account, as_pdf(), password=PASSWORD, protected=False)
    assert r.status_code == 422  # said open, sent a password
    assert stored(queue, phone.user.id) == (0, 0, 0)
    r = await upload(client, phone, account, as_csv())
    assert r.status_code == 202, r.text


async def test_uploading_again_adds_nothing(
    client: httpx.AsyncClient, phone: Phone, account: uuid.UUID, queue: Queue
) -> None:
    assert (await upload(client, phone, account, as_csv())).json()["new_count"] == 4
    await queue.work()
    r = await upload(client, phone, account, as_pdf())  # same period in another format
    assert (r.json()["parsed_count"], r.json()["new_count"]) == (4, 0)
    await queue.work()
    assert stored(queue, phone.user.id) == (2, 4, 4)


async def test_equal_lines_both_count(
    client: httpx.AsyncClient, phone: Phone, account: uuid.UUID, queue: Queue
) -> None:
    same = ["01/12/2026", "BANK CHARGE", "633500000009", "10.00", "", ""]
    r = await upload(client, phone, account, as_csv([same, same]))
    assert r.json()["new_count"] == 2, r.text
    assert stored(queue, phone.user.id) == (1, 2, 2)


def sources(queue: Queue, user_id: uuid.UUID) -> list[tuple[int, str]]:
    """(amount, sources) per transaction."""
    return queue.sql(  # type: ignore[return-value]
        "SELECT t.amount_paise, string_agg(e.source, '+' ORDER BY e.source) "
        "FROM transactions t JOIN transaction_sources s ON s.transaction_id = t.id "
        "JOIN raw_events e ON e.id = s.raw_event_id WHERE t.user_id = %s "
        "GROUP BY t.id, t.amount_paise ORDER BY t.amount_paise",
        user_id,
    )


ATM_SMS = sms("Rs.2000.00 withdrawn at ATM from A/c XX1234 on 03-12-26.", seconds=2 * 86400)


@pytest.mark.parametrize("sms_first", [True, False])
async def test_statement_line_joins_its_sms(
    client: httpx.AsyncClient,
    phone: Phone,
    account: uuid.UUID,
    queue: Queue,
    sms_first: bool,
) -> None:
    async def statement() -> None:
        assert (await upload(client, phone, account, as_csv())).status_code == 202
        await queue.work()

    async def message() -> None:
        await send(client, phone, queue, ATM_SMS)

    for step in (message, statement) if sms_first else (statement, message):
        await step()
    assert (200000, "sms+statement") in sources(queue, phone.user.id)
    assert stored(queue, phone.user.id)[2] == 4


async def test_reconcile_report(
    client: httpx.AsyncClient, phone: Phone, account: uuid.UUID, queue: Queue
) -> None:
    """AC8.2: unmatched lines on both sides; two possible SMS are never guessed between."""
    twice = [
        sms(f"Rs.2000.00 withdrawn at ATM from A/c XX1234. {n}", seconds=2 * 86400 + n * 600)
        for n in range(2)
    ]
    extra = sms("Rs.99.00 debited from A/c XX1234 to VPA cafe@ybl.", seconds=86400)
    await send(client, phone, queue, *twice, extra)
    assert (await upload(client, phone, account, as_csv())).status_code == 202
    await queue.work()
    r = await client.get("/api/v1/validation/status", headers=bearer(phone.access))
    report = r.json()["unreconciled"]
    assert sorted(x["amount_paise"] for x in report["sms_only"]) == [9900, 200000, 200000]
    assert report["sms_only_total"] == 3 and report["statement_only_total"] == 4
    assert sorted(x["amount_paise"] for x in report["statement_only"]) == [
        25000,
        200000,
        1523400,
        8500000,
    ]


async def test_upload_needs_an_own_account_and_a_sign_in(
    client: httpx.AsyncClient,
    phone: Phone,
    account: uuid.UUID,
    queue: Queue,
    make_user: UserFactory,
    clock: Clock,
) -> None:
    stranger = bearer(await login(client, await make_user(), clock))
    form = {"account_id": str(account), "password_protected": "false"}
    files = {"file": ("a.csv", as_csv())}
    r = await client.post(URL, data=form, files=files, headers=stranger)
    assert r.status_code == 404
    assert (await client.post(URL, data=form, files=files)).status_code == 401
    big = {"file": ("a.csv", b"0" * 21_000_000)}  # refused before it is read
    assert (await client.post(URL, data=form, files=big)).status_code == 401
    assert (await client.post(URL, data=form, files=files, headers=phone.auth)).status_code == 401
    ok = await upload(client, phone, account, as_csv())
    got = await client.get(f"/api/v1/uploads/{ok.json()['id']}", headers=stranger)
    assert got.status_code == 404


async def test_upload_limits(
    client: httpx.AsyncClient, phone: Phone, account: uuid.UUID, queue: Queue
) -> None:
    r = await upload(client, phone, account, b"0" * 21_000_000)
    assert r.status_code == 413
    r = await upload(client, phone, account, b"\x89PNG\r\n\x1a\n\x00")
    assert r.json()["type"] == "urn:arthashastra:problem:unsupported-file"
    r = await upload(client, phone, account, as_csv(ROWS[:1], ["a", "b"]))
    assert r.json()["type"] == "urn:arthashastra:problem:unreadable-statement"
    assert stored(queue, phone.user.id) == (0, 0, 0)
