"""Parse and dedup agents (AC5.3, AC6.1, AC6.2, plan M4)."""

from __future__ import annotations

import json
import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest

from arthashastra.agents import matching, runtime
from arthashastra.agents.requeue import reparse_failed, requeue_received
from arthashastra.config import Settings
from arthashastra.db.models import RawEvent, User
from arthashastra.parsers.sms.parse import ParsedSms
from arthashastra.security.crypto import Keys, decrypt

from .conftest import AppUser, Clock, bearer
from .ingesting import URL, Phone, batch, message, register
from .queueing import Queue, queue

__all__ = ["queue"]
pytestmark = pytest.mark.integration

START = datetime(2026, 12, 1, 4, 30, tzinfo=UTC)


@pytest.fixture
async def phone(client: httpx.AsyncClient, user: AppUser, clock: Clock) -> Phone:
    return await register(client, user, clock)


async def add_account(client: httpx.AsyncClient, phone: Phone, **fields: Any) -> uuid.UUID:
    body = {"kind": "bank", "institution": "HDFC Bank", "last4": "1234", **fields}
    r = await client.post("/api/v1/accounts", json=body, headers=bearer(phone.access))
    assert r.status_code == 201, r.text
    return uuid.UUID(r.json()["id"])


def sms(body: str, *, seconds: int = 0, sender: str = "VM-HDFCBK") -> dict[str, str]:
    at = START + timedelta(seconds=seconds)
    return {"sender": sender, "body": body, "received_at": at.isoformat()}


def upi(*, ref: str | None, amount: int = 250, seconds: int = 0, bal: str = "") -> dict[str, str]:
    text = f"Rs.{amount}.00 debited from A/c XX1234 to VPA swiggy@ybl"
    text += f" (UPI Ref No {ref})." if ref else " by UPI."
    return sms(text + bal, seconds=seconds)


async def send(client: httpx.AsyncClient, phone: Phone, queue: Queue, *messages: Any) -> None:
    r = await client.post(URL, json=batch(phone.id, list(messages)), headers=phone.auth)
    assert r.json()["accepted"] == len(messages), r.text
    await queue.work()
    assert {j[0] for j in queue.sql("SELECT status::text FROM procrastinate_jobs")} <= {"succeeded"}


def transactions(queue: Queue, user_id: uuid.UUID) -> list[tuple[Any, ...]]:
    """(id, account_id, amount, ref hmac, balance, codes, mode, sources) oldest first."""
    return queue.sql(
        "SELECT t.id, t.account_id, t.amount_paise, t.ref_no_hmac, t.balance_after_paise, "
        "t.codes, t.mode, (SELECT count(*) FROM transaction_sources s "
        "WHERE s.transaction_id = t.id) FROM transactions t WHERE t.user_id = %s "
        "ORDER BY t.occurred_at, t.id",
        user_id,
    )


def events(queue: Queue, user_id: uuid.UUID) -> list[tuple[Any, ...]]:
    """(status, error, has body) oldest first."""
    return queue.sql(
        "SELECT status, error, body_enc IS NOT NULL FROM raw_events WHERE user_id = %s "
        "ORDER BY received_at",
        user_id,
    )


def only_events_of(queue: Queue, user_id: uuid.UUID) -> None:
    """The requeue commands take every user: settle what earlier tests left behind."""
    queue.sql(
        "UPDATE raw_events SET status = 'ignored', body_enc = NULL WHERE user_id <> %s", user_id
    )


async def test_parse_stores_a_transaction_and_drops_the_body(
    client: httpx.AsyncClient, phone: Phone, queue: Queue, settings: Settings
) -> None:
    account = await add_account(client, phone)
    await send(client, phone, queue, upi(ref="633512345678", bal=" Avl Bal Rs.900.50"))
    ((txn_id, account_id, amount, ref, balance, codes, mode, sources),) = transactions(
        queue, phone.user.id
    )
    assert (account_id, amount, balance, mode, sources) == (account, 25000, 90050, "upi", 1)
    assert ref is not None and codes == ["UPI"]
    assert events(queue, phone.user.id) == [("parsed", None, False)]
    ((name_enc, kind, wrapped, version),) = queue.sql(
        "SELECT c.name_enc, c.kind, u.wrapped_data_key, u.key_version FROM transactions t "
        "JOIN counterparties c ON c.id = t.counterparty_id JOIN users u ON u.id = t.user_id "
        "WHERE t.id = %s",
        txn_id,
    )
    keys = Keys.from_settings(settings)
    key = keys.unwrap(bytes(wrapped), version=version, user_id=phone.user.id)
    assert decrypt(key, bytes(name_enc), column="counterparties.name_enc") == "swiggy@ybl"
    assert kind == "merchant"


async def test_account_of_another_bank_is_not_matched(
    client: httpx.AsyncClient, phone: Phone, queue: Queue
) -> None:
    await add_account(client, phone, institution="State Bank of India")
    await send(client, phone, queue, upi(ref="633512345678"))
    assert transactions(queue, phone.user.id)[0][1] is None


async def test_ignored_message(client: httpx.AsyncClient, phone: Phone, queue: Queue) -> None:
    await send(client, phone, queue, sms("Avl Bal in A/c XX1234 is Rs.12,000.00"))
    assert events(queue, phone.user.id) == [("ignored", None, False)]
    assert transactions(queue, phone.user.id) == []


async def test_parse_failed_path(
    client: httpx.AsyncClient, phone: Phone, queue: Queue, user: AppUser
) -> None:
    """AC5.3: an unknown wording gives parse_failed and one alert, and no crash."""
    bad = [sms(f"Your account XX1234 was debited. Check app {n}", seconds=n) for n in range(2)]
    await send(client, phone, queue, *bad)
    assert events(queue, user.id) == [("parse_failed", "no_amount", True)] * 2
    assert transactions(queue, user.id) == []
    alerts = queue.sql("SELECT ref_table, payload FROM alerts WHERE kind = 'parse_failed'")
    assert [a[0] for a in alerts] == ["HDFCBK"]  # one per sender and day
    assert "debited" not in json.dumps(alerts[0][1])


async def test_reparse_runs_failed_events_again(
    client: httpx.AsyncClient, phone: Phone, queue: Queue, user: AppUser
) -> None:
    only_events_of(queue, user.id)
    await send(client, phone, queue, sms("Your account XX1234 was debited. Check app"))
    async with runtime.session_scope() as db:
        assert await reparse_failed(db) == 1
    assert events(queue, user.id) == [("received", None, True)]
    await queue.work()
    assert events(queue, user.id) == [("parse_failed", "no_amount", True)]
    assert queue.one("SELECT count(*) FROM alerts WHERE kind = 'parse_failed'") == 1


async def test_requeue_events_left_by_m3(
    client: httpx.AsyncClient, phone: Phone, queue: Queue, user: AppUser
) -> None:
    only_events_of(queue, user.id)
    messages = [upi(ref="633500000001"), upi(ref="633500000002", seconds=600)]
    r = await client.post(URL, json=batch(phone.id, messages), headers=phone.auth)
    assert r.json()["accepted"] == 2
    async with runtime.session_scope() as db:
        assert await requeue_received(db) == (0, 0)  # their ingest jobs are still waiting
    queue.sql("TRUNCATE procrastinate_jobs, procrastinate_events CASCADE")
    queue.sql(
        "UPDATE raw_events SET body_enc = NULL WHERE user_id = %s AND received_at = %s",
        user.id,
        START,
    )
    async with runtime.session_scope() as db:
        assert await requeue_received(db) == (1, 1)
    await queue.work()
    assert events(queue, user.id) == [
        ("parse_failed", "body_expired", False),
        ("parsed", None, False),
    ]


async def test_dedup_three_sources(
    client: httpx.AsyncClient, phone: Phone, queue: Queue, settings: Settings
) -> None:
    """AC6.1: UPI SMS, bank debit SMS and statement line give one transaction."""
    account = await add_account(client, phone)
    await send(
        client,
        phone,
        queue,
        upi(ref="633512345678"),
        sms("Rs 250.00 debited from A/c XX1234. Avl Bal Rs 900.00", seconds=60),
    )
    # There is no statement parser until M5: the line is made up.
    line = ParsedSms(
        25000, "debit", "upi", "1234", "bank", "UPI SWIGGY", "633512345678", 90000,
        START, ("UPI",),
    )  # fmt: skip
    keys = Keys.from_settings(settings)
    async with runtime.session_scope() as db:
        event = RawEvent(
            user_id=phone.user.id,
            source="statement",
            body_hmac=b"statement-line",
            received_at=START,
            status="parsed",
        )
        db.add(event)
        await db.flush()
        user = await db.get_one(User, phone.user.id)
        assert await matching.record_transaction(db, keys, user, event, line) is None
    ((_, account_id, _, ref, balance, _, _, sources),) = transactions(queue, phone.user.id)
    assert (account_id, balance, sources) == (account, 90000, 3)
    assert ref is not None


@pytest.mark.parametrize("ref_first", [True, False])
async def test_dedup_in_either_order(
    client: httpx.AsyncClient, phone: Phone, queue: Queue, ref_first: bool
) -> None:
    await add_account(client, phone)
    pair = [upi(ref="633512345678"), upi(ref=None, seconds=90)]
    for one in pair if ref_first else pair[::-1]:
        await send(client, phone, queue, one)
    ((*_, ref, _, _, _, sources),) = transactions(queue, phone.user.id)
    assert ref is not None and sources == 2


async def test_dedup_no_false_merge(client: httpx.AsyncClient, phone: Phone, queue: Queue) -> None:
    """AC6.2: same amount and merchant 10 minutes apart with other refs stay two."""
    await add_account(client, phone)
    await send(client, phone, queue, upi(ref="633500000001"), upi(ref="633500000002", seconds=600))
    assert [t[-1] for t in transactions(queue, phone.user.id)] == [1, 1]


@pytest.mark.parametrize(
    "second",
    [
        upi(ref="633500000002", seconds=30),  # other reference
        upi(ref=None, seconds=600),  # too far apart
        upi(ref=None, seconds=30, bal=" Avl Bal Rs.100.00"),  # other balance
    ],
)
async def test_no_merge(
    client: httpx.AsyncClient, phone: Phone, queue: Queue, second: dict[str, str]
) -> None:
    await add_account(client, phone)
    await send(client, phone, queue, upi(ref="633500000001", bal=" Avl Bal Rs.350.00"), second)
    assert len(transactions(queue, phone.user.id)) == 2


async def test_no_time_merge_without_an_account(
    client: httpx.AsyncClient, phone: Phone, queue: Queue
) -> None:
    await send(client, phone, queue, upi(ref="633500000001"), upi(ref=None, seconds=30))
    assert len(transactions(queue, phone.user.id)) == 1 + 1


async def test_running_again_adds_nothing(
    client: httpx.AsyncClient, phone: Phone, queue: Queue
) -> None:
    await add_account(client, phone)
    await send(client, phone, queue, upi(ref="633512345678"))
    before = transactions(queue, phone.user.id), events(queue, phone.user.id)
    from arthashastra.agents.dedup import dedup
    from arthashastra.agents.parse import parse

    ((event_id,),) = queue.sql("SELECT id FROM raw_events WHERE user_id = %s", phone.user.id)
    async with runtime.session_scope() as db:
        await runtime.enqueue(db, parse, [event_id])
        await runtime.enqueue(db, dedup, [before[0][0][0]])
    await queue.work()
    assert (transactions(queue, phone.user.id), events(queue, phone.user.id)) == before


async def test_500_messages_and_no_sms_text_in_logs_or_jobs(
    client: httpx.AsyncClient,
    phone: Phone,
    queue: Queue,
    caplog: pytest.LogCaptureFixture,
    capsys: pytest.CaptureFixture[str],
) -> None:
    await add_account(client, phone)
    caplog.set_level(logging.INFO)
    await send(client, phone, queue, *[message(n) for n in range(500)])
    assert len(transactions(queue, phone.user.id)) == 500
    logged = capsys.readouterr()
    jobs = json.dumps(queue.sql("SELECT args FROM procrastinate_jobs"))
    for text in (logged.out, logged.err, caplog.text, jobs):
        assert "SHOPNAME" not in text and "debited" not in text


def swipe(shop: str, *, seconds: int) -> dict[str, str]:
    return sms(f"Rs.100.00 spent on Card XX1234 at {shop}.", seconds=seconds)


@pytest.mark.parametrize("second_shop", ["CAFE COFFEE DAY", "METRO RECHARGE"])
async def test_two_card_swipes_without_reference_stay_two(
    client: httpx.AsyncClient, phone: Phone, queue: Queue, second_shop: str
) -> None:
    await add_account(client, phone, kind="card")
    await send(
        client, phone, queue, swipe("CAFE COFFEE DAY", seconds=0), swipe(second_shop, seconds=60)
    )
    assert len(transactions(queue, phone.user.id)) == 2


async def test_no_merge_across_payees(
    client: httpx.AsyncClient, phone: Phone, queue: Queue
) -> None:
    await add_account(client, phone)
    other = sms("Rs 250.00 debited from A/c XX1234 to VPA zomato@ybl.", seconds=30)
    await send(client, phone, queue, upi(ref="633500000001"), other)
    assert len(transactions(queue, phone.user.id)) == 2
