"""M1 review hardening: fresh sign-in for sensitive changes, escalating lockout, argon2 off
the event loop, no-store on login, and concurrency of single-use checks."""

from __future__ import annotations

import asyncio
import threading
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import psycopg
import pytest
from fastapi import FastAPI

from arthashastra.config import Settings
from arthashastra.security import auth_service, passwords
from tests.soft_authenticator import SoftAuthenticator

from .conftest import ORIGIN, RP_ID, AppUser, Clock, bearer, login

pytestmark = pytest.mark.integration

COOKIE = "arthashastra_refresh"


def _age_sessions(conninfo: str, user_id: uuid.UUID, minutes: int) -> None:
    with psycopg.connect(conninfo) as c:
        c.execute(
            "UPDATE sessions SET created_at = now() - make_interval(mins => %s) WHERE user_id = %s",
            (minutes, user_id),
        )


def _user_row(conninfo: str, user_id: uuid.UUID) -> tuple[int, int, datetime | None]:
    with psycopg.connect(conninfo) as c:
        row = c.execute(
            "SELECT failed_logins, lockout_count, locked_until FROM users WHERE id = %s",
            (user_id,),
        ).fetchone()
    assert row is not None
    return row[0], row[1], row[2]


def _assert_reauth(r: httpx.Response) -> None:
    assert r.status_code == 403, r.text
    assert r.headers["content-type"].startswith("application/problem+json")
    body = r.json()
    assert body["type"] == "urn:arthashastra:problem:reauth-required"
    assert "Sign in again" in body["detail"]


# ------------------------------------------------------------------ fresh sign-in


async def test_passkey_enrol_and_device_add_need_fresh_sign_in(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    access = await login(client, user, clock)
    # fresh: both work
    r = await client.post("/api/v1/devices", json={"name": "Pixel"}, headers=bearer(access))
    assert r.status_code == 201
    r = await client.post("/api/v1/auth/webauthn/register/options", headers=bearer(access))
    assert r.status_code == 200
    challenge = r.json()

    _age_sessions(settings.conninfo, user.id, 6)
    _assert_reauth(
        await client.post("/api/v1/devices", json={"name": "Pixel"}, headers=bearer(access))
    )
    _assert_reauth(
        await client.post("/api/v1/auth/webauthn/register/options", headers=bearer(access))
    )
    auth = SoftAuthenticator(origin=ORIGIN, rp_id=RP_ID)
    _assert_reauth(
        await client.post(
            "/api/v1/auth/webauthn/register/verify",
            json={
                "challenge_token": challenge["challenge_token"],
                "credential": auth.create(challenge["options"]),
            },
            headers=bearer(access),
        )
    )
    # a refresh gives a new access token but not a fresh sign-in
    r = await client.post("/api/v1/auth/refresh")
    assert r.status_code == 200
    refreshed = r.json()["access_token"]
    _assert_reauth(
        await client.post("/api/v1/devices", json={"name": "Pixel"}, headers=bearer(refreshed))
    )
    # other routes still work with the old session
    assert (await client.get("/api/v1/me", headers=bearer(refreshed))).status_code == 200
    # a new full sign-in is fresh again
    fresh = await login(client, user, clock)
    r = await client.post("/api/v1/devices", json={"name": "Pixel"}, headers=bearer(fresh))
    assert r.status_code == 201


# ------------------------------------------------------------------ escalating lockout


async def _fail_until_locked(client: httpx.AsyncClient, u: AppUser) -> None:
    for _ in range(auth_service.MAX_FAILED):
        r = await client.post(
            "/api/v1/auth/login", json={"email": u.email, "password": "wrong password here"}
        )
        assert r.status_code == 401


def _unlock(conninfo: str, user_id: uuid.UUID) -> None:
    with psycopg.connect(conninfo) as c:
        c.execute(
            "UPDATE users SET locked_until = now() - interval '1 second' WHERE id = %s", (user_id,)
        )


def _lock_minutes(locked_until: datetime | None) -> float:
    assert locked_until is not None
    return (locked_until - datetime.now(UTC)).total_seconds() / 60


async def test_lockout_escalates_and_full_sign_in_clears_it(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    for expected in (15, 30, 60):
        await _fail_until_locked(client, user)
        _, count, until = _user_row(settings.conninfo, user.id)
        assert expected - 1 < _lock_minutes(until) <= expected
        _unlock(settings.conninfo, user.id)
    assert count == 3

    # capped at 24 hours
    with psycopg.connect(settings.conninfo) as c:
        c.execute("UPDATE users SET lockout_count = 40 WHERE id = %s", (user.id,))
    await _fail_until_locked(client, user)
    _, _, until = _user_row(settings.conninfo, user.id)
    assert 24 * 60 - 1 < _lock_minutes(until) <= 24 * 60
    _unlock(settings.conninfo, user.id)

    # a password-only success does not clear the counter; a full sign-in does
    r = await client.post(
        "/api/v1/auth/login", json={"email": user.email, "password": user.password}
    )
    assert r.status_code == 200
    assert _user_row(settings.conninfo, user.id)[1] == 41
    await login(client, user, clock)
    failed, count, until = _user_row(settings.conninfo, user.id)
    assert (failed, count, until) == (0, 0, None)


async def test_reset_password_keeps_lockout_count(
    client: httpx.AsyncClient, user: AppUser, settings: Settings
) -> None:
    await _fail_until_locked(client, user)
    _unlock(settings.conninfo, user.id)
    r = await client.post(
        "/api/v1/auth/password/reset",
        json={
            "email": user.email,
            "recovery_code": user.recovery_codes[0],
            "new_password": "a fresh long passphrase",
        },
    )
    assert r.status_code == 204
    failed, count, _ = _user_row(settings.conninfo, user.id)
    assert failed == 0 and count == 1


# ------------------------------------------------------------------ argon2 and headers


async def test_argon2_runs_off_the_event_loop(
    client: httpx.AsyncClient, user: AppUser, monkeypatch: pytest.MonkeyPatch
) -> None:
    loop_thread = threading.get_ident()
    threads: list[int] = []
    real_verify = passwords.verify_password

    def recording(h: str, p: str) -> bool:
        threads.append(threading.get_ident())
        return real_verify(h, p)

    monkeypatch.setattr(passwords, "verify_password", recording)
    await client.post("/api/v1/auth/login", json={"email": user.email, "password": user.password})
    await client.post("/api/v1/auth/login", json={"email": "ghost@example.com", "password": "x"})
    assert len(threads) == 2 and loop_thread not in threads
    assert passwords.argon2_limiter().total_tokens == passwords.ARGON2_THREADS == 2


async def test_login_holds_no_db_connection_during_argon2(
    app: FastAPI,
    client: httpx.AsyncClient,
    user: AppUser,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Queued logins must not drain the connection pool while they wait for argon2.
    held: list[int] = []
    real_verify = passwords.verify_password

    def recording(h: str, p: str) -> bool:
        held.append(app.state.engine.pool.checkedout())
        return real_verify(h, p)

    monkeypatch.setattr(passwords, "verify_password", recording)
    r = await client.post(
        "/api/v1/auth/login", json={"email": user.email, "password": user.password}
    )
    assert r.status_code == 200
    r = await client.post(
        "/api/v1/auth/login", json={"email": "ghost@example.com", "password": "x"}
    )
    assert r.status_code == 401
    assert held == [0, 0]


async def test_login_response_is_not_cached(client: httpx.AsyncClient, user: AppUser) -> None:
    r = await client.post(
        "/api/v1/auth/login", json={"email": user.email, "password": user.password}
    )
    assert r.status_code == 200
    assert r.headers["cache-control"] == "no-store"


# ------------------------------------------------------------------ concurrency


async def test_concurrent_totp_code_used_once(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    pendings = []
    for _ in range(4):
        r = await client.post(
            "/api/v1/auth/login", json={"email": user.email, "password": user.password}
        )
        pendings.append(r.json()["pending_token"])
    clock.tick()
    code = user.totp(clock.now)
    results = await asyncio.gather(
        *(
            client.post("/api/v1/auth/totp/verify", json={"pending_token": p, "code": code})
            for p in pendings
        )
    )
    assert sorted(r.status_code for r in results) == [200, 401, 401, 401]


async def test_concurrent_recovery_code_used_once(client: httpx.AsyncClient, user: AppUser) -> None:
    pendings = []
    for _ in range(4):
        r = await client.post(
            "/api/v1/auth/login", json={"email": user.email, "password": user.password}
        )
        pendings.append(r.json()["pending_token"])
    code = user.recovery_codes[3]
    results = await asyncio.gather(
        *(
            client.post("/api/v1/auth/totp/verify", json={"pending_token": p, "code": code})
            for p in pendings
        )
    )
    assert sorted(r.status_code for r in results) == [200, 401, 401, 401]


async def test_concurrent_refresh_rotates_once(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    await login(client, user, clock)
    token = client.cookies[COOKIE]
    results = await asyncio.gather(
        *(
            client.post("/api/v1/auth/refresh", headers={"Cookie": f"{COOKIE}={token}"})
            for _ in range(4)
        )
    )
    assert sorted(r.status_code for r in results) == [200, 401, 401, 401]


def test_lock_durations() -> None:
    assert auth_service.lock_duration(0) == timedelta(minutes=15)
    assert auth_service.lock_duration(1) == timedelta(minutes=30)
    assert auth_service.lock_duration(6) == timedelta(hours=16)
    assert auth_service.lock_duration(7) == timedelta(hours=24)
    assert auth_service.lock_duration(10_000) == timedelta(hours=24)
