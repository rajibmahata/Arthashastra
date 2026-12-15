"""Server side of AC-S1 to AC-S4: ciphertext only, idempotent push, paging, snapshots."""

from __future__ import annotations

import base64
import os
import uuid
from typing import Any

import httpx
import psycopg
import pytest

from arthashastra.config import Settings

from .conftest import AppUser, Clock, UserFactory, bearer, blob, login

pytestmark = pytest.mark.integration
API = "/api/v1"


def rec(marker: bytes = b"") -> str:
    """Looks like a sync record to the server: version byte, nonce, ciphertext."""
    return base64.b64encode(blob(60)[:1] + os.urandom(30) + marker + os.urandom(20)).decode()


async def _device(client: httpx.AsyncClient, token: str) -> uuid.UUID:
    r = await client.post(f"{API}/devices", json={"name": "Pixel"}, headers=bearer(token))
    assert r.status_code == 201, r.text
    return uuid.UUID(r.json()["id"])


async def _setup(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> tuple[dict[str, str], uuid.UUID]:
    token = await login(client, user, clock)
    return bearer(token), await _device(client, token)


def _push(device: uuid.UUID, records: list[str], key: str | None = None) -> dict[str, Any]:
    return {
        "device_id": str(device),
        "idempotency_key": key or uuid.uuid4().hex,
        "records": records,
    }


async def test_push_pull_roundtrip_is_ciphertext_only(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    h, dev = await _setup(client, user, clock)
    sent = [rec(), rec()]
    r = await client.post(f"{API}/sync/push", json=_push(dev, sent), headers=h)
    assert r.status_code == 200 and not r.json()["replayed"]
    pulled = await client.get(f"{API}/sync/pull", params={"since": 0}, headers=h)
    out = pulled.json()
    assert [x["ciphertext"] for x in out["records"]] == sent and not out["has_more"]
    assert [x["seq"] for x in out["records"]] == r.json()["seqs"]
    with psycopg.connect(settings.conninfo) as c:
        stored = [
            bytes(b)
            for (b,) in c.execute(
                "SELECT ciphertext FROM sync_records WHERE user_id=%s", (user.id,)
            )
        ]
    # stored byte for byte; the table has no other column that could hold content
    assert stored == [base64.b64decode(x) for x in sent]


async def test_push_is_idempotent(client: httpx.AsyncClient, user: AppUser, clock: Clock) -> None:
    h, dev = await _setup(client, user, clock)
    body = _push(dev, [rec(), rec(), rec()], key="retry-key-0001")
    first = (await client.post(f"{API}/sync/push", json=body, headers=h)).json()
    again = (await client.post(f"{API}/sync/push", json=body, headers=h)).json()
    assert again["replayed"] and again["seqs"] == first["seqs"]
    pulled = (await client.get(f"{API}/sync/pull", params={"since": 0}, headers=h)).json()
    assert len(pulled["records"]) == 3


async def test_pull_pages(client: httpx.AsyncClient, user: AppUser, clock: Clock) -> None:
    h, dev = await _setup(client, user, clock)
    await client.post(f"{API}/sync/push", json=_push(dev, [rec() for _ in range(5)]), headers=h)
    p1 = (await client.get(f"{API}/sync/pull", params={"since": 0, "limit": 2}, headers=h)).json()
    assert len(p1["records"]) == 2 and p1["has_more"]
    p2 = (
        await client.get(
            f"{API}/sync/pull", params={"since": p1["next_seq"], "limit": 10}, headers=h
        )
    ).json()
    assert len(p2["records"]) == 3 and not p2["has_more"]
    p3 = (await client.get(f"{API}/sync/pull", params={"since": p2["next_seq"]}, headers=h)).json()
    assert p3["records"] == [] and p3["next_seq"] == p2["next_seq"]


async def test_users_and_devices_are_separate(
    client: httpx.AsyncClient, user: AppUser, make_user: UserFactory, clock: Clock
) -> None:
    h, dev = await _setup(client, user, clock)
    await client.post(f"{API}/sync/push", json=_push(dev, [rec()]), headers=h)
    other = await make_user()
    clock.tick()
    h2, dev2 = await _setup(client, other, clock)
    assert (await client.get(f"{API}/sync/pull", params={"since": 0}, headers=h2)).json()[
        "records"
    ] == []
    # another user's device id is a 404, not a 403
    r = await client.post(f"{API}/sync/push", json=_push(dev, [rec()]), headers=h2)
    assert r.status_code == 404
    assert (
        await client.post(f"{API}/sync/push", json=_push(dev2, [rec()]), headers=h2)
    ).status_code == 200


async def test_bad_records_are_refused(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    h, dev = await _setup(client, user, clock)
    for bad in (
        "not base64 !!",
        base64.b64encode(b"\x09" + os.urandom(60)).decode(),
        base64.b64encode(b"\x01abc").decode(),
    ):
        r = await client.post(f"{API}/sync/push", json=_push(dev, [bad]), headers=h)
        assert r.status_code == 422, bad
    assert (
        await client.post(f"{API}/sync/push", json=_push(dev, []), headers=h)
    ).status_code == 422
    assert (
        await client.post(f"{API}/sync/push", json=_push(dev, [rec()] * 501), headers=h)
    ).status_code == 422


async def test_snapshot_prunes_and_restores(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    h, dev = await _setup(client, user, clock)
    seqs = (
        await client.post(f"{API}/sync/push", json=_push(dev, [rec() for _ in range(4)]), headers=h)
    ).json()["seqs"]
    assert (await client.get(f"{API}/sync/snapshot", headers=h)).status_code == 404
    snap = rec(b"snapshot")
    ahead = await client.put(
        f"{API}/sync/snapshot", json={"upto_seq": seqs[-1] + 1000, "ciphertext": snap}, headers=h
    )
    assert ahead.status_code == 409
    ok = await client.put(
        f"{API}/sync/snapshot", json={"upto_seq": seqs[1], "ciphertext": snap}, headers=h
    )
    assert ok.status_code == 204
    later = (await client.post(f"{API}/sync/push", json=_push(dev, [rec()]), headers=h)).json()[
        "seqs"
    ]
    got = (await client.get(f"{API}/sync/snapshot", headers=h)).json()
    assert got == {"upto_seq": seqs[1], "ciphertext": snap}
    pulled = (
        await client.get(f"{API}/sync/pull", params={"since": got["upto_seq"]}, headers=h)
    ).json()
    assert [r["seq"] for r in pulled["records"]] == [seqs[2], seqs[3], *later]
    assert pulled["snapshot_upto"] == seqs[1]
    old = await client.put(
        f"{API}/sync/snapshot", json={"upto_seq": seqs[0], "ciphertext": snap}, headers=h
    )
    assert old.status_code == 409
    with psycopg.connect(settings.conninfo) as c:
        row = c.execute(
            "SELECT count(*) FROM sync_records WHERE user_id=%s AND seq<=%s", (user.id, seqs[1])
        ).fetchone()
    assert row == (0,)


async def test_sync_needs_sign_in(client: httpx.AsyncClient) -> None:
    assert (await client.get(f"{API}/sync/pull")).status_code == 401
    assert (await client.get(f"{API}/sync/snapshot")).status_code == 401
