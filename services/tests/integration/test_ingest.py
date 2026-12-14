"""POST /ingest/sms and the ingest agent (AC2.2, plan M3 D1 to D3)."""

from __future__ import annotations

import json
import logging
import uuid
from collections.abc import AsyncIterator

import httpx
import pytest

from arthashastra.agents import ingest, runtime
from arthashastra.api.app import create_app
from arthashastra.api.routers import ingest as ingest_routes
from arthashastra.config import Settings
from arthashastra.security.crypto import Keys, decrypt

from .conftest import AppUser, Clock, UserFactory, bearer, make_settings
from .ingesting import SENDER, URL, Phone, batch, message, register
from .queueing import Queue, queue

__all__ = ["queue"]
pytestmark = pytest.mark.integration

OTP = "482913 is your OTP for a txn of Rs 500. Do not share it."
WARNS = "Rs 75.00 debited from A/c XX1234. Never share your OTP with anyone."


@pytest.fixture
async def phone(client: httpx.AsyncClient, user: AppUser, clock: Clock) -> Phone:
    return await register(client, user, clock)


def events(queue: Queue, user_id: uuid.UUID) -> list[tuple[object, ...]]:
    return queue.sql(
        "SELECT id, sender, body_enc, status, source, received_at FROM raw_events "
        "WHERE user_id = %s ORDER BY received_at",
        user_id,
    )


async def test_ingest_idempotent(client: httpx.AsyncClient, phone: Phone, queue: Queue) -> None:
    """AC2.2: re-sending the same batch creates no new raw_events and no new jobs."""
    messages = [message(n) for n in range(5)]
    body = batch(phone.id, [*messages, messages[0]])  # also a repeat inside one batch
    r = await client.post(URL, json=body, headers=phone.auth)
    assert r.status_code == 202, r.text
    assert r.json() == {"accepted": 5, "duplicate": 1, "rejected_sender": 0, "rejected_otp": 0}
    first = events(queue, phone.user.id)
    jobs = queue.jobs("ingest")
    assert len(first) == 5 and len(jobs) == 5
    assert {j[3]["raw_event_id"] for j in jobs} == {str(e[0]) for e in first}

    r = await client.post(URL, json=body, headers=phone.auth)
    assert r.json() == {"accepted": 0, "duplicate": 6, "rejected_sender": 0, "rejected_otp": 0}
    assert events(queue, phone.user.id) == first
    assert queue.jobs("ingest") == jobs

    # also after the worker has finished the jobs
    await queue.work()
    assert {j[1] for j in queue.jobs("ingest")} == {"succeeded"}
    r = await client.post(URL, json=body, headers=phone.auth)
    assert r.json()["accepted"] == 0
    assert len(queue.jobs("ingest")) == 5
    assert events(queue, phone.user.id) == first  # still received, M4 parses them


async def test_same_text_at_another_time_is_new(
    client: httpx.AsyncClient, phone: Phone, queue: Queue
) -> None:
    a, b = message(1), message(2)
    b["body"] = a["body"]
    r = await client.post(URL, json=batch(phone.id, [a, b]), headers=phone.auth)
    assert r.json()["accepted"] == 2
    # the same instant written with another offset is the same message
    c = dict(a, received_at="2026-12-01T10:01:00+05:30")
    r = await client.post(URL, json=batch(phone.id, [c]), headers=phone.auth)
    assert r.json()["duplicate"] == 1, r.json()


async def test_same_sms_through_another_operator_is_a_duplicate(
    client: httpx.AsyncClient, phone: Phone, queue: Queue
) -> None:
    """The identity uses the 6 character header; the full sender is still stored."""
    first = message(0, sender="VM-HDFCBK")
    r = await client.post(URL, json=batch(phone.id, [first]), headers=phone.auth)
    assert r.json()["accepted"] == 1
    again = [dict(first, sender=s) for s in ("AD-HDFCBK-S", "hdfcbk")]
    r = await client.post(URL, json=batch(phone.id, again), headers=phone.auth)
    assert (r.json()["accepted"], r.json()["duplicate"]) == (0, 2)
    other_bank = dict(first, sender="VM-ICICIB")
    r = await client.post(URL, json=batch(phone.id, [other_bank]), headers=phone.auth)
    assert r.json()["accepted"] == 1
    assert sorted(str(e[1]) for e in events(queue, phone.user.id)) == ["VM-HDFCBK", "VM-ICICIB"]


async def test_422_names_the_bad_message(
    client: httpx.AsyncClient, phone: Phone, queue: Queue
) -> None:
    """The companion drops the named message and sends the rest again (docs/04)."""
    body = batch(phone.id, [message(0), {**message(1), "body": ""}])
    r = await client.post(URL, json=body, headers=phone.auth)
    assert r.status_code == 422
    assert [e["loc"][:3] for e in r.json()["errors"]] == [["body", "messages", 1]]


async def test_body_is_stored_encrypted(
    client: httpx.AsyncClient, phone: Phone, queue: Queue, settings: Settings
) -> None:
    sent = message(0)
    await client.post(URL, json=batch(phone.id, [sent]), headers=phone.auth)
    ((_, sender, blob, status, source, _),) = events(queue, phone.user.id)
    assert (sender, status, source) == (SENDER, "received", "sms")
    assert isinstance(blob, bytes) and b"SHOPNAME" not in blob
    keys = Keys.from_settings(settings)
    ((wrapped, version),) = queue.sql(
        "SELECT wrapped_data_key, key_version FROM users WHERE id = %s", phone.user.id
    )
    key = keys.unwrap(wrapped, version=version, user_id=phone.user.id)
    assert decrypt(key, blob, column="raw_events.body_enc") == sent["body"]
    assert queue.one("SELECT last_seen_at FROM devices WHERE id = %s", phone.id) is not None


async def test_personal_and_otp_messages_are_not_stored(
    client: httpx.AsyncClient, phone: Phone, queue: Queue
) -> None:
    messages = [
        message(0, sender="+919876543210", body="see you at dinner"),
        message(1, sender="VM-AMAZON", body="your parcel is here"),
        message(2, body=OTP),
        message(3, body=WARNS),
    ]
    r = await client.post(URL, json=batch(phone.id, messages), headers=phone.auth)
    assert r.json() == {"accepted": 1, "duplicate": 0, "rejected_sender": 2, "rejected_otp": 1}
    ((_, sender, *_),) = events(queue, phone.user.id)
    assert sender == SENDER and len(queue.jobs("ingest")) == 1


async def test_only_this_device_token_is_accepted(
    client: httpx.AsyncClient,
    phone: Phone,
    queue: Queue,
    make_user: UserFactory,
    clock: Clock,
) -> None:
    body = batch(phone.id, [message(0)])
    for headers in ({}, bearer(phone.access), bearer("dev_unknown")):
        r = await client.post(URL, json=body, headers=headers)
        assert r.status_code == 401, headers
    # wrong device_id: a random one, and the one of another user
    other = await register(client, await make_user(), clock)
    for wrong in (uuid.uuid4(), other.id):
        r = await client.post(URL, json=batch(wrong, [message(0)]), headers=phone.auth)
        assert r.status_code == 403, r.text
        assert r.headers["content-type"].startswith("application/problem+json")
    # revoked device
    r = await client.delete(f"/api/v1/devices/{phone.id}", headers=bearer(phone.access))
    assert r.status_code == 204
    assert (await client.post(URL, json=body, headers=phone.auth)).status_code == 401
    assert events(queue, phone.user.id) == [] and queue.jobs("ingest") == []


async def test_limits(client: httpx.AsyncClient, phone: Phone, queue: Queue) -> None:
    too_many = batch(phone.id, [message(n) for n in range(501)])
    assert (await client.post(URL, json=too_many, headers=phone.auth)).status_code == 422
    r = await client.post(URL, json=batch(phone.id, []), headers=phone.auth)
    assert r.status_code == 422

    big = json.dumps(batch(phone.id, [message(0)])) + " " * 1_000_001
    as_json = {**phone.auth, "Content-Type": "application/json"}
    r = await client.post(URL, content=big, headers=as_json)
    assert r.status_code == 413, r.text
    assert r.headers["content-type"].startswith("application/problem+json")

    async def chunks() -> AsyncIterator[bytes]:  # no Content-Length header
        for _ in range(11):
            yield b" " * 100_000

    r = await client.post(URL, content=chunks(), headers=as_json)
    assert r.status_code == 413
    assert events(queue, phone.user.id) == []

    full = batch(phone.id, [message(n) for n in range(500)])
    r = await client.post(URL, json=full, headers=phone.auth)
    assert r.status_code == 202 and r.json()["accepted"] == 500
    assert len(queue.jobs("ingest")) == 500


@pytest.mark.parametrize(
    "change",
    [
        {"received_at": "2026-12-01T10:00:00"},  # no time zone
        {"received_at": "0001-01-01T00:00:00+05:30"},
        {"received_at": "9999-12-31T23:59:59-05:30"},
        {"body": ""},
        {"body": "SECRETTEXT" * 500},
        {"body": "SECRETTEXT \ud800"},
        {"sender": "x" * 65},
        {"extra": "SECRETTEXT"},
    ],
)
async def test_bad_messages_are_422_without_echo(
    client: httpx.AsyncClient, phone: Phone, queue: Queue, change: dict[str, str]
) -> None:
    body = batch(phone.id, [{**message(0), **change}])
    as_json = {**phone.auth, "Content-Type": "application/json"}
    r = await client.post(URL, content=json.dumps(body), headers=as_json)
    assert r.status_code == 422, r.text
    assert "SECRETTEXT" not in r.text and "SHOPNAME" not in r.text


async def test_rate_limit_is_per_device(
    migrated: str, make_user: UserFactory, clock: Clock, queue: Queue
) -> None:
    app = create_app(make_settings(migrated, rate_limit_enabled=True))
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="https://testserver"
    ) as client:
        one = await register(client, await make_user(), clock)
        two = await register(client, await make_user(), clock)
        for _ in range(30):
            r = await client.post(URL, json=batch(one.id, [message(0)]), headers=one.auth)
            assert r.status_code == 202, r.text
        r = await client.post(URL, json=batch(one.id, [message(0)]), headers=one.auth)
        assert r.status_code == 429
        r = await client.post(URL, json=batch(two.id, [message(0)]), headers=two.auth)
        assert r.status_code == 202, r.text
    await app.state.engine.dispose()


async def test_outbox_rolled_back_request_leaves_no_job(
    client: httpx.AsyncClient, phone: Phone, queue: Queue, monkeypatch: pytest.MonkeyPatch
) -> None:
    real = ingest_routes.enqueue
    seen: list[int] = []

    async def enqueue_then_fail(*args: object, **kwargs: object) -> int:
        seen.append(await real(*args, **kwargs))  # type: ignore[arg-type]
        raise RuntimeError("crash before commit")

    monkeypatch.setattr(ingest_routes, "enqueue", enqueue_then_fail)
    with pytest.raises(RuntimeError):
        await client.post(URL, json=batch(phone.id, [message(0)]), headers=phone.auth)
    assert seen == [1]  # the job row was written, then the transaction rolled back
    assert queue.jobs("ingest") == [] and events(queue, phone.user.id) == []

    monkeypatch.setattr(ingest_routes, "enqueue", real)
    r = await client.post(URL, json=batch(phone.id, [message(0)]), headers=phone.auth)
    assert r.status_code == 202
    ((_, status, attempts, args, lock),) = queue.jobs("ingest")
    ((event_id, *_),) = events(queue, phone.user.id)
    assert (status, attempts) == ("todo", 0)
    assert args == {"raw_event_id": str(event_id)} and lock == f"ingest:{event_id}"


async def test_enqueue_once_per_entity(queue: Queue) -> None:
    """A job already waiting for an entity is not added again, and the transaction survives."""
    a, b = uuid.uuid4(), uuid.uuid4()
    async with runtime.session_scope() as db:
        assert await runtime.enqueue(db, ingest.ingest, [a]) == 1
    assert queue.jobs("ingest")[0][3] == {"raw_event_id": str(a)}
    async with runtime.session_scope() as db:
        assert await runtime.enqueue(db, ingest.ingest, [a, b]) == 1
        assert await runtime.enqueue(db, ingest.ingest, []) == 0
    assert [j[3]["raw_event_id"] for j in queue.jobs("ingest")] == [str(a), str(b)]


async def test_agent_is_a_no_op_for_missing_or_handled_events(
    client: httpx.AsyncClient, phone: Phone, queue: Queue
) -> None:
    await client.post(URL, json=batch(phone.id, [message(0)]), headers=phone.auth)
    queue.sql(
        "UPDATE raw_events SET status = 'ignored', body_enc = NULL WHERE user_id = %s",
        phone.user.id,
    )
    async with runtime.session_scope() as db:
        await runtime.enqueue(db, ingest.ingest, [uuid.uuid4()])
    await queue.work()
    assert {j[1] for j in queue.jobs("ingest")} == {"succeeded"}


async def test_no_sms_text_or_numbers_in_logs_or_job_rows(
    client: httpx.AsyncClient,
    phone: Phone,
    queue: Queue,
    capsys: pytest.CaptureFixture[str],
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    messages = [
        message(0, body="Rs 5 debited to SECRETPAYEE"),
        message(1, sender="+919876543210", body="SECRETPERSONAL"),
        message(2, body="SECRETOTP 482913 is your OTP"),
    ]
    await client.post(URL, json=batch(phone.id, messages), headers=phone.auth)
    await queue.work()
    out = capsys.readouterr()
    seen = out.out + out.err + caplog.text
    seen += json.dumps(queue.sql("SELECT row_to_json(j) FROM procrastinate_jobs j"))
    for secret in ("SECRETPAYEE", "SECRETPERSONAL", "SECRETOTP", "9876543210", "482913"):
        assert secret not in seen
    assert '"job_done"' in out.out and '"agent": "ingest"' in out.out
