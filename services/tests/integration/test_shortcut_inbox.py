"""M13: the iPhone Shortcut forwards a bank SMS; the server parses it, seals the result to the
user's inbox key and keeps only ciphertext until a device collects it (docs/12)."""

from __future__ import annotations

import base64
import json
import logging
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import psycopg
import pytest
from nacl.public import PrivateKey, SealedBox

from arthashastra.config import Settings
from arthashastra.db.session import make_engine, make_session_factory
from arthashastra.security.housekeeping import run_once

from .conftest import AppUser, Clock, UserFactory, bearer, login

pytestmark = pytest.mark.integration
API = "/api/v1"
SENDER = "VM-HDFCBK"
BODY = (
    "Rs.250.00 debited from A/c XX1234 on 01-12-26 to VPA swiggy@ybl (UPI Ref No 633512345678). "
    "Avl Bal Rs.12,345.67. Not you? Call 18002586161"
)
AT = "2026-12-01T10:15:30+05:30"
SOURCE_HASH = "27de7a5b8d99704704251d8fc2fed69bc43da87e3600e54e406ab899ac963a7b"


async def ios_token(client: httpx.AsyncClient, user: AppUser, clock: Clock) -> tuple[str, str]:
    """(device token, user access token)"""
    access = await login(client, user, clock)
    r = await client.post(
        f"{API}/devices", json={"name": "iPhone", "platform": "ios"}, headers=bearer(access)
    )
    assert r.status_code == 201, r.text
    return r.json()["device_token"], access


def keypair() -> tuple[PrivateKey, str]:
    private = PrivateKey.generate()
    return private, base64.b64encode(bytes(private.public_key)).decode()


async def put_key(client: httpx.AsyncClient, access: str, public_b64: str) -> None:
    r = await client.put(
        f"{API}/inbox/key", json={"public_key": public_b64}, headers=bearer(access)
    )
    assert r.status_code == 204, r.text


def open_item(private: PrivateKey, ciphertext_b64: str) -> dict[str, object]:
    blob = base64.b64decode(ciphertext_b64)
    assert blob[0] == 1
    return json.loads(SealedBox(private).decrypt(blob[1:]))  # type: ignore[no-any-return]


def forward(
    client: httpx.AsyncClient, token: str, body: str = BODY, sender: str = SENDER, at: str = AT
) -> object:
    return client.post(
        f"{API}/shortcut/sms",
        json={"sender": sender, "body": body, "received_at": at},
        headers=bearer(token),
    )


async def test_forward_queue_collect_and_acknowledge(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    token, access = await ios_token(client, user, clock)
    private, public = keypair()
    await put_key(client, access, public)

    r = await forward(client, token)  # type: ignore[misc]
    assert r.status_code == 200, r.text
    assert r.json() == {"status": "queued", "reason": None}

    r = await client.get(f"{API}/inbox", headers=bearer(access))
    items = r.json()["items"]
    assert len(items) == 1 and r.json()["more"] is False
    payload = open_item(private, items[0]["ciphertext"])
    assert payload["kind"] == "parsed" and payload["v"] == 1
    assert payload["header"] == "HDFCBK"
    txn = payload["transaction"]
    assert isinstance(txn, dict)
    assert txn["amount_paise"] == 25000 and txn["direction"] == "debit"
    assert txn["counterparty_raw"] == "swiggy@ybl" and txn["account_last4"] == "1234"
    # The value the phone computes for the same SMS (the vector is also asserted in
    # packages/core/test/inbox.test.ts), so a message can never be counted twice.
    assert payload["source_hash"] == SOURCE_HASH
    assert "body" not in payload and "sender" not in payload

    r = await client.post(
        f"{API}/inbox/ack", json={"ids": [items[0]["id"]]}, headers=bearer(access)
    )
    assert r.json() == {"removed": 1}
    assert (await client.get(f"{API}/inbox", headers=bearer(access))).json()["items"] == []


async def test_server_holds_ciphertext_only(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    token, access = await ios_token(client, user, clock)
    _private, public = keypair()
    await put_key(client, access, public)
    assert (await forward(client, token)).status_code == 200  # type: ignore[attr-defined]
    with psycopg.connect(settings.conninfo) as conn:
        rows = conn.execute("select ciphertext, dedupe_hash from inbox_items").fetchall()
        assert len(rows) >= 1
        for ciphertext, dedupe in rows:
            blob = bytes(ciphertext) + bytes(dedupe)
            for needle in (b"swiggy", b"633512345678", b"25000", b"1234", b"HDFC", b"Rs."):
                assert needle not in blob
        # nothing else in the database learned the message either
        dump = conn.execute(
            "select string_agg(t::text, ' ') from (select * from audit_log) t"
        ).fetchone()
        assert dump is not None and "swiggy" not in str(dump[0])


async def test_filtered_ignored_and_failed(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    token, access = await ios_token(client, user, clock)
    private, public = keypair()
    await put_key(client, access, public)

    otp = await forward(client, token, "123456 is your OTP. Do not share it with anyone.")  # type: ignore[misc]
    assert otp.json()["status"] == "filtered"
    personal = await forward(client, token, "lunch tomorrow?", sender="+919812345678")  # type: ignore[misc]
    assert personal.json()["status"] == "filtered"
    info = await forward(client, token, "Dear customer, your statement is ready. Avl bal Rs 100")  # type: ignore[misc]
    assert info.json()["status"] == "ignored"
    assert (await client.get(f"{API}/inbox", headers=bearer(access))).json()["items"] == []

    bad = await forward(client, token, "Rs 500 debited from your account")  # type: ignore[misc]
    assert bad.json()["status"] == "failed_queued"
    item = (await client.get(f"{API}/inbox", headers=bearer(access))).json()["items"][0]
    payload = open_item(private, item["ciphertext"])
    # a failed message is sealed whole, so a device can retry after a parser update
    assert payload["kind"] == "failed" and payload["body"] == "Rs 500 debited from your account"
    assert payload["reason"] == "no_account"


async def test_a_resent_message_is_queued_once(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    token, access = await ios_token(client, user, clock)
    _private, public = keypair()
    await put_key(client, access, public)
    first = await forward(client, token)  # type: ignore[misc]
    second = await forward(client, token)  # type: ignore[misc]
    assert first.json()["status"] == "queued" and second.json()["status"] == "duplicate"
    assert len((await client.get(f"{API}/inbox", headers=bearer(access))).json()["items"]) == 1
    other = await forward(client, token, at="2026-12-01T10:15:31+05:30")  # type: ignore[misc]
    assert other.json()["status"] == "queued"


async def test_needs_a_key_and_the_right_kind_of_token(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    token, access = await ios_token(client, user, clock)
    no_key = await forward(client, token)  # type: ignore[misc]
    assert no_key.status_code == 409
    assert "Open Arthashastra" in no_key.json()["detail"]

    _private, public = keypair()
    await put_key(client, access, public)
    # a signed in user token is not a device token, and a device token cannot read the inbox
    assert (await forward(client, access)).status_code == 401  # type: ignore[attr-defined]
    assert (await forward(client, "not-a-token")).status_code == 401  # type: ignore[attr-defined]
    assert (await client.get(f"{API}/inbox", headers=bearer(token))).status_code == 401
    assert (
        await client.put(f"{API}/inbox/key", json={"public_key": public}, headers=bearer(token))
    ).status_code == 401
    assert (await client.post(f"{API}/shortcut/sms", json={})).status_code == 401


async def test_a_removed_device_stops_working(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    token, access = await ios_token(client, user, clock)
    _private, public = keypair()
    await put_key(client, access, public)
    devices = (await client.get(f"{API}/devices", headers=bearer(access))).json()
    ios = next(d for d in devices if d["platform"] == "ios")
    assert (
        await client.delete(f"{API}/devices/{ios['id']}", headers=bearer(access))
    ).status_code == 204
    assert (await forward(client, token)).status_code == 401  # type: ignore[attr-defined]


async def test_key_validation(client: httpx.AsyncClient, user: AppUser, clock: Clock) -> None:
    _token, access = await ios_token(client, user, clock)
    for bad in ("short", base64.b64encode(b"x" * 31).decode(), "!" * 44):
        r = await client.put(f"{API}/inbox/key", json={"public_key": bad}, headers=bearer(access))
        assert r.status_code == 422


async def test_people_only_see_and_clear_their_own_inbox(
    client: httpx.AsyncClient, make_user: UserFactory, clock: Clock
) -> None:
    a = await make_user()
    b = await make_user()
    token_a, access_a = await ios_token(client, a, clock)
    _pa, pub_a = keypair()
    await put_key(client, access_a, pub_a)
    assert (await forward(client, token_a)).status_code == 200  # type: ignore[attr-defined]
    item = (await client.get(f"{API}/inbox", headers=bearer(access_a))).json()["items"][0]

    access_b = await login(client, b, clock)
    assert (await client.get(f"{API}/inbox", headers=bearer(access_b))).json()["items"] == []
    r = await client.post(f"{API}/inbox/ack", json={"ids": [item["id"]]}, headers=bearer(access_b))
    assert r.json() == {"removed": 0}
    assert len((await client.get(f"{API}/inbox", headers=bearer(access_a))).json()["items"]) == 1
    # an item sealed for A cannot be opened with B's key
    private_b, _ = keypair()
    with pytest.raises(Exception):  # noqa: B017
        open_item(private_b, item["ciphertext"])


async def test_old_items_expire(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    token, access = await ios_token(client, user, clock)
    _private, public = keypair()
    await put_key(client, access, public)
    assert (await forward(client, token)).status_code == 200  # type: ignore[attr-defined]
    old = datetime.now(UTC) - timedelta(days=15)
    with psycopg.connect(settings.conninfo, autocommit=True) as conn:
        conn.execute("update inbox_items set created_at = %s", (old,))
    engine = make_engine(settings)
    try:
        async with make_session_factory(engine)() as db:
            assert (await run_once(db))["inbox_expired"] >= 1
    finally:
        await engine.dispose()
    assert (await client.get(f"{API}/inbox", headers=bearer(access))).json()["items"] == []


async def test_forwarding_stores_no_text_and_logs_none(
    client: httpx.AsyncClient,
    user: AppUser,
    clock: Clock,
    settings: Settings,
    caplog: pytest.LogCaptureFixture,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Like AC-P1: no readable text in any table, temp file or log line."""
    token, access = await ios_token(client, user, clock)
    _private, public = keypair()
    await put_key(client, access, public)
    caplog.set_level(logging.DEBUG)
    capsys.readouterr()
    marker = f"zz{uuid.uuid4().hex[:8]}"
    body = BODY.replace("swiggy", marker)
    assert (await forward(client, token, body)).status_code == 200  # type: ignore[attr-defined]
    seen = caplog.text + capsys.readouterr().out + capsys.readouterr().err
    for needle in (marker, "633512345678", "12,345.67", SENDER):
        assert needle not in seen
    with psycopg.connect(settings.conninfo) as conn:
        tables = [
            r[0] for r in conn.execute("select tablename from pg_tables where schemaname='public'")
        ]
        for t in tables:
            row = conn.execute(f"select string_agg(x::text, ' ') from \"{t}\" x").fetchone()  # noqa: S608
            assert row is None or marker not in str(row[0]), t


async def test_oversized_and_malformed_bodies_are_refused(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    token, access = await ios_token(client, user, clock)
    _private, public = keypair()
    await put_key(client, access, public)
    assert (await forward(client, token, "x" * 2001)).status_code == 422  # type: ignore[attr-defined]
    r = await client.post(
        f"{API}/shortcut/sms", json={"sender": SENDER, "body": BODY}, headers=bearer(token)
    )
    assert r.status_code == 422
    r = await client.post(
        f"{API}/shortcut/sms",
        content=b"{" + b" " * 20_000 + b"}",
        headers={**bearer(token), "Content-Type": "application/json"},
    )
    assert r.status_code in (413, 422)


def test_cross_language_vector_matches_the_server() -> None:
    """fixtures/inbox-seal-vector.json is opened by the TypeScript tests (inbox.test.ts). It must
    still be what this server code produces, and still open with the test key."""
    from pathlib import Path

    from nacl.public import PrivateKey

    from arthashastra.api.routers.inbox import seal

    vec = json.loads(
        (Path(__file__).parents[3] / "fixtures" / "inbox-seal-vector.json").read_text("utf-8")
    )
    private = PrivateKey(base64.b64decode(vec["private_key_b64"]))
    assert open_item(private, vec["ciphertext_b64"]) == vec["payload"]
    assert vec["payload"]["source_hash"] == SOURCE_HASH
    resealed = base64.b64encode(seal(bytes(private.public_key), vec["payload"])).decode()
    assert open_item(private, resealed) == vec["payload"]


async def test_keep_failed_can_be_switched_off(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, app: object
) -> None:
    """INBOX_KEEP_FAILED=false: a message the server cannot read is dropped, nothing waits."""
    token, access = await ios_token(client, user, clock)
    _private, public = keypair()
    await put_key(client, access, public)
    st = app.state  # type: ignore[attr-defined]
    st.settings = st.settings.model_copy(update={"inbox_keep_failed": False})
    r = await forward(client, token, "Rs 500 debited from your account")  # type: ignore[misc]
    assert r.json() == {"status": "failed", "reason": "no_account"}
    assert (await client.get(f"{API}/inbox", headers=bearer(access))).json()["items"] == []
    ok = await forward(client, token)  # type: ignore[misc]  # readable messages still queue
    assert ok.json()["status"] == "queued"


async def test_retention_days_come_from_settings(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    token, access = await ios_token(client, user, clock)
    _private, public = keypair()
    await put_key(client, access, public)
    assert (await forward(client, token)).status_code == 200  # type: ignore[attr-defined]
    with psycopg.connect(settings.conninfo, autocommit=True) as conn:
        conn.execute(
            "update inbox_items set created_at = %s", (datetime.now(UTC) - timedelta(days=5),)
        )
    engine = make_engine(settings)
    try:
        async with make_session_factory(engine)() as db:
            assert (await run_once(db, inbox_days=14))["inbox_expired"] == 0
            assert (await run_once(db, inbox_days=3))["inbox_expired"] >= 1
    finally:
        await engine.dispose()
