"""Auth flows on real PostgreSQL: login, TOTP replay, recovery codes, lockout, refresh
rotation and reuse, logout, password reset, sessions, devices, audit."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any

import httpx
import psycopg
import pytest
from fastapi import Depends, FastAPI

from arthashastra.api.app import create_app
from arthashastra.api.deps import device_principal
from arthashastra.config import Settings
from arthashastra.db.models import Device
from arthashastra.security import auth_service, passwords

from .conftest import AppUser, Clock, UserFactory, auth_key, bearer, login, make_settings

pytestmark = pytest.mark.integration

COOKIE = "arthashastra_refresh"


def _audit(conninfo: str, user_id: uuid.UUID) -> list[tuple[str, dict[str, Any], bytes | None]]:
    with psycopg.connect(conninfo) as c:
        rows = c.execute(
            "SELECT action, detail, ip_hmac FROM audit_log WHERE user_id = %s "
            "ORDER BY created_at, id",
            (user_id,),
        ).fetchall()
    return [(r[0], r[1], r[2]) for r in rows]


async def _pending(client: httpx.AsyncClient, u: AppUser) -> str:
    r = await client.post("/api/v1/auth/login", json={"email": u.email, "auth_key": u.password})
    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body) == {"pending_token", "expires_in", "methods"}
    assert body["expires_in"] == 300
    token: str = body["pending_token"]
    return token


async def test_login_totp_me(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    access = await login(client, user, clock)
    me = await client.get("/api/v1/me", headers=bearer(access))
    assert me.status_code == 200
    body = me.json()
    assert body["id"] == str(user.id)
    assert body["email"].endswith("@example.com") and body["email"].startswith("u***")
    assert body["recovery_codes_left"] == 10 and body["passkeys"] == 0
    actions = [a for a, _, _ in _audit(settings.conninfo, user.id)]
    assert actions[-2:] == ["login_password_ok", "login"]


async def test_refresh_cookie_attributes(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    pending = await _pending(client, user)
    clock.tick()
    r = await client.post(
        "/api/v1/auth/totp/verify", json={"pending_token": pending, "code": user.totp(clock.now)}
    )
    cookie = r.headers["set-cookie"]
    assert cookie.startswith(f"{COOKIE}=")
    low = cookie.lower()
    assert "httponly" in low and "secure" in low and "samesite=strict" in low
    assert "path=/api/v1/auth" in low
    body = r.json()
    assert body["token_type"] == "bearer" and body["expires_in"] == 900
    assert COOKIE not in r.text  # refresh token is only in the cookie


async def test_unknown_email_and_wrong_password_look_the_same(
    client: httpx.AsyncClient, user: AppUser, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[str] = []
    real_verify = passwords.verify_password

    def counting(h: str, p: str) -> bool:
        calls.append("verify")
        return real_verify(h, p)

    monkeypatch.setattr(passwords, "verify_password", counting)
    wrong = await client.post(
        "/api/v1/auth/login", json={"email": user.email, "auth_key": auth_key("wrong")}
    )
    n_wrong = len(calls)
    unknown = await client.post(
        "/api/v1/auth/login",
        json={"email": "nobody-here@example.com", "auth_key": auth_key("wrong")},
    )
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()
    assert wrong.headers.get("www-authenticate") == unknown.headers.get("www-authenticate")
    # both paths run exactly one argon2 verification, so timing does not reveal the account
    assert n_wrong == 1 and len(calls) == 2


async def test_totp_code_cannot_be_reused(
    client: httpx.AsyncClient,
    user: AppUser,
    clock: Clock,
    settings: Settings,
) -> None:
    clock.tick()
    code = user.totp(clock.now)
    p1 = await _pending(client, user)
    ok = await client.post("/api/v1/auth/totp/verify", json={"pending_token": p1, "code": code})
    assert ok.status_code == 200
    p2 = await _pending(client, user)
    replay = await client.post("/api/v1/auth/totp/verify", json={"pending_token": p2, "code": code})
    assert replay.status_code == 401
    # an older step is refused too, the next step works
    old = await client.post(
        "/api/v1/auth/totp/verify",
        json={"pending_token": p2, "code": user.totp(clock.now - 30)},
    )
    assert old.status_code == 401
    clock.tick()
    nxt = await client.post(
        "/api/v1/auth/totp/verify", json={"pending_token": p2, "code": user.totp(clock.now)}
    )
    assert nxt.status_code == 200
    assert "second_factor_failed" in [a for a, _, _ in _audit(settings.conninfo, user.id)]


async def test_recovery_code_single_use(
    client: httpx.AsyncClient,
    user: AppUser,
    settings: Settings,
) -> None:
    code = user.recovery_codes[0]
    p = await _pending(client, user)
    r = await client.post(
        "/api/v1/auth/totp/verify",
        json={"pending_token": p, "code": code.upper().replace("-", " ")},
    )
    assert r.status_code == 200
    assert r.json()["recovery_codes_left"] == 9
    p = await _pending(client, user)
    again = await client.post("/api/v1/auth/totp/verify", json={"pending_token": p, "code": code})
    assert again.status_code == 401
    with psycopg.connect(settings.conninfo) as c:
        hashes = [
            row[0]
            for row in c.execute(
                "SELECT code_hash FROM recovery_codes WHERE user_id = %s", (user.id,)
            ).fetchall()
        ]
    assert len(hashes) == 10
    for h in hashes:
        for plain in user.recovery_codes:
            assert plain.encode() not in h and plain.replace("-", "").encode() not in h
    assert "recovery_code_used" in [a for a, _, _ in _audit(settings.conninfo, user.id)]


async def test_lockout_after_failed_attempts(
    client: httpx.AsyncClient,
    user: AppUser,
    clock: Clock,
    settings: Settings,
) -> None:
    for _ in range(auth_service.MAX_FAILED):
        r = await client.post(
            "/api/v1/auth/login", json={"email": user.email, "auth_key": auth_key("wrong")}
        )
        assert r.status_code == 401
    # locked: even the right password fails, with the same response
    locked = await client.post(
        "/api/v1/auth/login", json={"email": user.email, "auth_key": user.password}
    )
    assert locked.status_code == 401
    assert locked.json() == r.json()
    actions = [a for a, _, _ in _audit(settings.conninfo, user.id)]
    assert actions.count("login_failed") >= auth_service.MAX_FAILED
    assert "lockout" in actions and "login_refused_locked" in actions
    # every audit row from a request has the IP as HMAC only
    for action, detail, ip_hmac in _audit(settings.conninfo, user.id):
        if action == "user_created":  # written by the CLI, no request IP
            continue
        assert ip_hmac is not None and len(ip_hmac) == 32 and b"127.0.0.1" not in ip_hmac
        assert user.password not in str(detail)
    # the lock expires
    with psycopg.connect(settings.conninfo) as c:
        c.execute(
            "UPDATE users SET locked_until = now() - interval '1 second' WHERE id = %s", (user.id,)
        )
    await login(client, user, clock)


async def test_second_factor_failures_count_toward_lockout(
    client: httpx.AsyncClient, user: AppUser
) -> None:
    p = await _pending(client, user)
    for _ in range(auth_service.MAX_FAILED):
        r = await client.post(
            "/api/v1/auth/totp/verify", json={"pending_token": p, "code": "000000"}
        )
        assert r.status_code == 401
    r = await client.post(
        "/api/v1/auth/totp/verify", json={"pending_token": p, "code": user.recovery_codes[1]}
    )
    assert r.status_code == 401  # locked, so even a valid recovery code is refused


async def test_refresh_rotation_and_reuse_revokes_session(
    client: httpx.AsyncClient,
    user: AppUser,
    clock: Clock,
    settings: Settings,
) -> None:
    access = await login(client, user, clock)
    old_refresh = client.cookies[COOKIE]
    r = await client.post("/api/v1/auth/refresh")
    assert r.status_code == 200
    new_refresh = client.cookies[COOKIE]
    assert new_refresh != old_refresh
    new_access = r.json()["access_token"]
    assert (await client.get("/api/v1/me", headers=bearer(new_access))).status_code == 200

    # a stolen old token is presented: the whole session is revoked
    reuse = await client.post("/api/v1/auth/refresh", headers={"Cookie": f"{COOKIE}={old_refresh}"})
    assert reuse.status_code == 401
    after = await client.post("/api/v1/auth/refresh", headers={"Cookie": f"{COOKIE}={new_refresh}"})
    assert after.status_code == 401
    for tok in (access, new_access):
        assert (await client.get("/api/v1/me", headers=bearer(tok))).status_code == 401
    assert "refresh_reuse" in [a for a, _, _ in _audit(settings.conninfo, user.id)]


async def test_a_code_is_needed_again_after_30_days_of_daily_use(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, monkeypatch: pytest.MonkeyPatch
) -> None:
    """CR-078: refreshing never makes a sign in last longer than 30 days."""
    await login(client, user, clock)
    start = datetime.now(UTC)
    for day in (1, 10, 20, 29):
        now = start + timedelta(days=day)
        monkeypatch.setattr(auth_service, "utcnow", lambda now=now: now)
        assert (await client.post("/api/v1/auth/refresh")).status_code == 200
    late = start + timedelta(days=30, minutes=1)
    monkeypatch.setattr(auth_service, "utcnow", lambda: late)
    assert (await client.post("/api/v1/auth/refresh")).status_code == 401


async def test_refresh_rejects_garbage(client: httpx.AsyncClient) -> None:
    for value in ("", "x", "not-a-uuid.secret", f"{uuid.uuid4()}.secret"):
        r = await client.post("/api/v1/auth/refresh", headers={"Cookie": f"{COOKIE}={value}"})
        assert r.status_code == 401
    assert (await client.post("/api/v1/auth/refresh")).status_code == 401


async def test_logout(client: httpx.AsyncClient, user: AppUser, clock: Clock) -> None:
    access = await login(client, user, clock)
    refresh = client.cookies[COOKIE]
    r = await client.post("/api/v1/auth/logout")
    assert r.status_code == 204
    assert (
        'arthashastra_refresh=""' in r.headers["set-cookie"]
        or "Max-Age=0" in r.headers["set-cookie"]
    )
    assert (await client.get("/api/v1/me", headers=bearer(access))).status_code == 401
    r = await client.post("/api/v1/auth/refresh", headers={"Cookie": f"{COOKIE}={refresh}"})
    assert r.status_code == 401
    # logout without a cookie is harmless
    assert (await client.post("/api/v1/auth/logout")).status_code == 204


async def test_sessions_list_and_revoke(
    client: httpx.AsyncClient,
    user: AppUser,
    make_user: UserFactory,
    clock: Clock,
) -> None:
    a1 = await login(client, user, clock)
    a2 = await login(client, user, clock)
    r = await client.get("/api/v1/sessions", headers=bearer(a1))
    assert r.status_code == 200
    sessions = r.json()
    assert len(sessions) == 2
    assert sum(s["current"] for s in sessions) == 1
    assert {s["auth_method"] for s in sessions} == {"password_totp"}
    other = next(s for s in sessions if not s["current"])
    assert (
        await client.delete(f"/api/v1/sessions/{other['id']}", headers=bearer(a1))
    ).status_code == 204
    assert (await client.get("/api/v1/me", headers=bearer(a2))).status_code == 401
    assert (await client.get("/api/v1/me", headers=bearer(a1))).status_code == 200
    # another user's session is a 404, never a 403
    stranger = await make_user()
    a3 = await login(client, stranger, clock)
    current = next(s for s in (await client.get("/api/v1/sessions", headers=bearer(a1))).json())
    r = await client.delete(f"/api/v1/sessions/{current['id']}", headers=bearer(a3))
    assert r.status_code == 404
    assert (
        await client.delete(f"/api/v1/sessions/{uuid.uuid4()}", headers=bearer(a1))
    ).status_code == 404


async def test_devices_scoped_tokens(
    app: FastAPI,
    client: httpx.AsyncClient,
    user: AppUser,
    clock: Clock,
    settings: Settings,
) -> None:
    # Stand-in for an M3 ingest route: the only kind of route that takes a device token.
    @app.get("/api/v1/test-ingest")
    async def ingest(device: Annotated[Device, Depends(device_principal)]) -> dict[str, str]:
        return {"device": str(device.id)}

    access = await login(client, user, clock)
    r = await client.post("/api/v1/devices", json={"name": "Owner Pixel 8"}, headers=bearer(access))
    assert r.status_code == 201
    assert r.headers["cache-control"] == "no-store"
    body = r.json()
    token, dev_id = body["device_token"], body["id"]
    assert body["name"] == "Owner Pixel 8"
    with psycopg.connect(settings.conninfo) as c:
        row = c.execute(
            "SELECT name_enc, token_hash FROM devices WHERE id = %s", (dev_id,)
        ).fetchone()
    assert row is not None
    assert b"Pixel" not in row[0] and token.encode() not in row[1]

    # the device token works on ingest; access, pending and wrong tokens do not
    ok = await client.get("/api/v1/test-ingest", headers=bearer(token))
    assert ok.status_code == 200 and ok.json() == {"device": dev_id}
    for bad in (access, "dev_wrong", "x"):
        assert (await client.get("/api/v1/test-ingest", headers=bearer(bad))).status_code == 401
    assert (await client.get("/api/v1/test-ingest")).status_code == 401

    assert (
        await client.delete(f"/api/v1/devices/{dev_id}", headers=bearer(access))
    ).status_code == 204
    assert (
        await client.delete(f"/api/v1/devices/{dev_id}", headers=bearer(access))
    ).status_code == 404
    # a removed device is refused at once
    assert (await client.get("/api/v1/test-ingest", headers=bearer(token))).status_code == 401
    actions = [a for a, _, _ in _audit(settings.conninfo, user.id)]
    assert "device_added" in actions and "device_removed" in actions


async def test_rate_limit_on_login(migrated: str, user: AppUser) -> None:
    app = create_app(make_settings(migrated, rate_limit_enabled=True))
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="https://testserver"
        ) as c:
            codes = [
                (
                    await c.post(
                        "/api/v1/auth/login",
                        json={"email": "x@example.com", "auth_key": auth_key("wrong")},
                    )
                ).status_code
                for _ in range(6)
            ]
            r = await c.post("/api/v1/auth/totp/verify", json={"pending_token": "x", "code": "1"})
    finally:
        await app.state.engine.dispose()
    assert codes[:5] == [401] * 5 and codes[5] == 429
    assert r.status_code == 401  # separate limit per route


async def test_audit_log_is_append_only(settings: Settings, user: AppUser) -> None:
    with psycopg.connect(settings.conninfo) as c:
        for sql in (
            "UPDATE audit_log SET action = 'x' WHERE user_id = %s",
            "DELETE FROM audit_log WHERE user_id = %s",
        ):
            with pytest.raises(psycopg.errors.RaiseException):
                c.execute(sql, (user.id,))
            c.rollback()
        with pytest.raises(psycopg.errors.RaiseException):
            c.execute("TRUNCATE audit_log")
        c.rollback()
        n = c.execute("SELECT count(*) FROM audit_log WHERE user_id = %s", (user.id,)).fetchone()
    assert n is not None and n[0] >= 1  # user_created


async def test_devices_list(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    """The list shows the person's own device names, platform and last seen; not revoked ones."""
    access = await login(client, user, clock)
    pixel = (
        await client.post("/api/v1/devices", json={"name": "Owner Pixel"}, headers=bearer(access))
    ).json()
    web = (
        await client.post(
            "/api/v1/devices",
            json={"name": "Web browser", "platform": "web"},
            headers=bearer(access),
        )
    ).json()
    listed = (await client.get("/api/v1/devices", headers=bearer(access))).json()
    assert [(d["name"], d["platform"]) for d in listed] == [
        ("Owner Pixel", "android"),
        ("Web browser", "web"),
    ]
    assert all("device_token" not in d for d in listed)
    assert listed[0]["last_seen_at"] is None
    bad = await client.post(
        "/api/v1/devices", json={"name": "x", "platform": "toaster"}, headers=bearer(access)
    )
    assert bad.status_code == 422
    await client.delete(f"/api/v1/devices/{pixel['id']}", headers=bearer(access))
    after = (await client.get("/api/v1/devices", headers=bearer(access))).json()
    assert [d["id"] for d in after] == [web["id"]]


async def test_refresh_cookie_is_secure_unless_a_test_server_turns_it_off(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, app: FastAPI
) -> None:
    await login(client, user, clock)
    r = await client.post("/api/v1/auth/refresh")
    assert "secure" in r.headers["set-cookie"].lower()
    app.state.settings = app.state.settings.model_copy(update={"cookie_secure": False})
    r = await client.post("/api/v1/auth/refresh")
    assert r.status_code == 200
    assert "secure" not in r.headers["set-cookie"].lower()
