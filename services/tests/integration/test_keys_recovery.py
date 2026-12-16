"""M2 acceptance: AC-K1 to K6 on the server side, and signup, prelogin, recovery, admin."""

from __future__ import annotations

import base64
import os
import re
import uuid
from typing import Any

import httpx
import psycopg
import pytest

from arthashastra.config import Settings
from arthashastra.notify import email as mailer

from .conftest import AppUser, Clock, UserFactory, auth_key, bearer, blob, login

pytestmark = pytest.mark.integration

API = "/api/v1"
KDF = {"opslimit": 3, "memlimit": 64 * 1024 * 1024}


def b64(raw: bytes) -> str:
    return base64.b64encode(raw).decode()


def _signup_body(email: str, mode: str = "admin", key: str | None = None) -> dict[str, object]:
    return {
        "email": email,
        "kdf_salt": b64(os.urandom(16)),
        "kdf_params": KDF,
        "auth_key": key or auth_key(email),
        "dk_by_password": b64(blob()),
        "dk_by_admin": b64(blob(81)) if mode == "admin" else None,
        "dk_by_code": b64(blob()) if mode == "code" else None,
        "recovery_mode": mode,
    }


def _sql(settings: Settings, sql: str, *args: object) -> list[tuple[Any, ...]]:
    with psycopg.connect(settings.conninfo, autocommit=True) as c:
        cur = c.execute(sql, args)
        return cur.fetchall() if cur.description else []


@pytest.fixture
def mails(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, str]]:
    sent: list[tuple[str, str]] = []

    async def fake(settings: Settings, to: str, subject: str, body: str) -> bool:
        sent.append((subject, body))
        return True

    monkeypatch.setattr(mailer, "send_email", fake)
    return sent


def _code(mails: list[tuple[str, str]]) -> str:
    match = re.search(r"code is (\d{6})", mails[-1][1])
    assert match
    return match.group(1)


async def _admin(make_user: UserFactory, settings: Settings) -> AppUser:
    u = await make_user()
    _sql(settings, "UPDATE users SET role = 'admin' WHERE id = %s", u.id)
    return u


async def test_signup_stores_no_password_and_returns_totp_once(
    client: httpx.AsyncClient, settings: Settings
) -> None:
    email = f"new-{uuid.uuid4().hex[:8]}@example.com"
    body = _signup_body(email)
    r = await client.post(f"{API}/auth/signup", json=body)
    assert r.status_code == 201, r.text
    out = r.json()
    assert out["totp_secret"] and len(out["recovery_codes"]) >= 5
    rows = _sql(
        settings,
        "SELECT password_hash, kdf_salt, recovery_mode FROM users WHERE id = %s",
        out["user_id"],
    )
    pw_hash, salt, mode = rows[0]
    assert str(pw_hash).startswith("$argon2id$") and body["auth_key"] not in str(pw_hash)
    assert bytes(salt) == base64.b64decode(str(body["kdf_salt"])) and mode == "admin"
    kinds = {
        k
        for (k,) in _sql(
            settings, "SELECT kind FROM wrapped_keys WHERE user_id = %s", out["user_id"]
        )
    }
    assert kinds == {"password", "admin"}
    again = await client.post(f"{API}/auth/signup", json=body)
    assert again.status_code == 409


async def test_signup_validation_and_closed(
    client: httpx.AsyncClient, app, settings: Settings
) -> None:  # type: ignore[no-untyped-def]
    bad = _signup_body("x@example.com")
    bad["auth_key"] = "short"
    assert (await client.post(f"{API}/auth/signup", json=bad)).status_code == 422
    mismatch = _signup_body("y@example.com")
    mismatch["dk_by_admin"] = None  # admin mode needs the admin blob
    assert (await client.post(f"{API}/auth/signup", json=mismatch)).status_code == 422
    junk = _signup_body("z@example.com")
    junk["dk_by_password"] = b64(b"\x09" + os.urandom(60))
    assert (await client.post(f"{API}/auth/signup", json=junk)).status_code == 422
    app.state.settings.allow_signup = False
    r = await client.post(f"{API}/auth/signup", json=_signup_body("closed@example.com"))
    assert r.status_code == 403


async def test_prelogin_does_not_reveal_accounts(client: httpx.AsyncClient, user: AppUser) -> None:
    known = await client.post(f"{API}/auth/prelogin", json={"email": user.email})
    ghost = {"email": "ghost-nobody@example.com"}
    a = await client.post(f"{API}/auth/prelogin", json=ghost)
    b = await client.post(f"{API}/auth/prelogin", json=ghost)
    assert known.status_code == a.status_code == 200
    assert a.json() == b.json()  # stable fake salt
    assert set(known.json()) == set(a.json()) == {"kdf_salt", "kdf_params"}
    assert len(base64.b64decode(a.json()["kdf_salt"])) == 16
    assert known.json()["kdf_salt"] != a.json()["kdf_salt"]


async def test_login_returns_password_blob_and_params(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    r = await client.post(
        f"{API}/auth/login", json={"email": user.email, "auth_key": user.password}
    )
    clock.tick()
    r = await client.post(
        f"{API}/auth/totp/verify",
        json={"pending_token": r.json()["pending_token"], "code": user.totp(clock.now)},
    )
    out = r.json()
    assert set(out["wrapped_keys"]) == {"password"}
    stored = _sql(
        settings, "SELECT blob FROM wrapped_keys WHERE user_id = %s AND kind = 'password'", user.id
    )
    assert base64.b64decode(out["wrapped_keys"]["password"]) == bytes(stored[0][0])
    assert out["kdf_params"] == KDF and out["recovery_mode"] == "admin"


async def test_change_password_rewraps_without_touching_sync_data(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    _sql(
        settings,
        "INSERT INTO sync_records (user_id, ciphertext, size) VALUES (%s, %s, 3)",
        user.id,
        b"abc",
    )
    token = await login(client, user, clock)
    new_key, new_blob = auth_key("brand new"), blob()
    body = {
        "current_auth_key": b64(base64.b64decode(user.password)),
        "auth_key": new_key,
        "kdf_salt": b64(os.urandom(16)),
        "kdf_params": KDF,
        "dk_by_password": b64(new_blob),
    }
    wrong = await client.post(
        f"{API}/keys/password",
        json={**body, "current_auth_key": auth_key("no")},
        headers=bearer(token),
    )
    assert wrong.status_code == 401
    ok = await client.post(f"{API}/keys/password", json=body, headers=bearer(token))
    assert ok.status_code == 204
    assert (
        _sql(settings, "SELECT ciphertext FROM sync_records WHERE user_id = %s", user.id)[0][0]
        == b"abc"
    )
    stored = _sql(
        settings, "SELECT blob FROM wrapped_keys WHERE user_id = %s AND kind = 'password'", user.id
    )
    assert bytes(stored[0][0]) == new_blob
    old = await client.post(
        f"{API}/auth/login", json={"email": user.email, "auth_key": user.password}
    )
    assert old.status_code == 401
    user.password = new_key
    clock.tick()
    await login(client, user, clock)


async def test_put_key_rules(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, make_user: UserFactory
) -> None:
    token = await login(client, user, clock)
    h = bearer(token)
    ok = await client.put(f"{API}/keys/passkey:abc_1", json={"blob": b64(blob())}, headers=h)
    assert ok.status_code == 204
    assert (
        await client.put(f"{API}/keys/code", json={"blob": b64(blob())}, headers=h)
    ).status_code == 409
    assert (
        await client.put(f"{API}/keys/weird", json={"blob": b64(blob())}, headers=h)
    ).status_code == 404
    assert (
        await client.put(f"{API}/keys/admin", json={"blob": b64(blob(10))}, headers=h)
    ).status_code == 422
    other = await make_user(mode="code")
    clock.tick()
    t2 = await login(client, other, clock)
    r = await client.put(f"{API}/keys/admin", json={"blob": b64(blob(81))}, headers=bearer(t2))
    assert r.status_code == 409  # Only I can recover: the admin never gets a copy (AC-K5)


async def test_admin_recovery_flow(
    client: httpx.AsyncClient,
    make_user: UserFactory,
    user: AppUser,
    clock: Clock,
    settings: Settings,
    mails: list[tuple[str, str]],
) -> None:
    admin = await _admin(make_user, settings)
    # forgot password: email code, then a request waits for the admin
    assert (
        await client.post(f"{API}/recovery/request", json={"email": user.email})
    ).status_code == 204
    code = _code(mails)
    bad = await client.post(f"{API}/recovery/verify", json={"email": user.email, "code": "000000"})
    assert bad.status_code == 400
    v = await client.post(f"{API}/recovery/verify", json={"email": user.email, "code": code})
    assert v.status_code == 200 and v.json()["mode"] == "admin"
    rid, st = v.json()["request_id"], v.json()["status_token"]
    status = f"{API}/recovery/status"
    assert (await client.get(status, params={"request_id": rid, "token": st})).json() == {
        "status": "pending"
    }
    assert (
        await client.get(status, params={"request_id": rid, "token": "x" * 20})
    ).status_code == 404

    # a normal user cannot see the admin panel at all
    clock.tick()
    ut = await login(client, user, clock)
    assert (await client.get(f"{API}/admin/recovery", headers=bearer(ut))).status_code == 404

    clock.tick()
    at = await login(client, admin, clock)
    h = bearer(at)
    listed = (await client.get(f"{API}/admin/recovery", headers=h)).json()
    assert any(x["id"] == rid and x["status"] == "pending" for x in listed)
    assert (
        await client.get(f"{API}/admin/recovery/{rid}/blob", headers=h)
    ).status_code == 409  # not approved
    assert (await client.post(f"{API}/admin/recovery/{rid}/approve", headers=h)).status_code == 204
    got = await client.get(f"{API}/admin/recovery/{rid}/blob", headers=h)
    stored = _sql(
        settings, "SELECT blob FROM wrapped_keys WHERE user_id = %s AND kind = 'admin'", user.id
    )
    assert base64.b64decode(got.json()["dk_by_admin"]) == bytes(stored[0][0])

    temp = auth_key("temporary password")
    done = await client.post(
        f"{API}/admin/recovery/{rid}/complete",
        json={
            "auth_key": temp,
            "kdf_salt": b64(os.urandom(16)),
            "kdf_params": KDF,
            "dk_by_password": b64(blob()),
        },
        headers=h,
    )
    assert done.status_code == 204
    assert (await client.get(f"{API}/admin/users", headers=h)).status_code == 200
    # the old session is gone, the temporary password works but must be changed first
    assert (await client.get(f"{API}/me", headers=bearer(ut))).status_code == 401
    user.password = temp
    clock.tick()
    nt = await login(client, user, clock)
    me = await client.get(f"{API}/me", headers=bearer(nt))
    assert me.status_code == 200 and me.json()["must_change_password"] is True
    assert (await client.get(f"{API}/sessions", headers=bearer(nt))).status_code == 403
    chosen = auth_key("my chosen one")
    r = await client.post(
        f"{API}/keys/password",
        json={
            "current_auth_key": temp,
            "auth_key": chosen,
            "kdf_salt": b64(os.urandom(16)),
            "kdf_params": KDF,
            "dk_by_password": b64(blob()),
        },
        headers=bearer(nt),
    )
    assert r.status_code == 204
    assert (await client.get(f"{API}/sessions", headers=bearer(nt))).status_code == 200
    # a finished request cannot be completed again
    again = await client.post(
        f"{API}/admin/recovery/{rid}/complete",
        json={
            "auth_key": temp,
            "kdf_salt": b64(os.urandom(16)),
            "kdf_params": KDF,
            "dk_by_password": b64(blob()),
        },
        headers=h,
    )
    assert again.status_code == 409


async def test_recovery_request_hides_unknown_emails(
    client: httpx.AsyncClient, mails: list[tuple[str, str]]
) -> None:
    r = await client.post(f"{API}/recovery/request", json={"email": "ghost-x@example.com"})
    assert r.status_code == 204 and mails == []
    v = await client.post(
        f"{API}/recovery/verify", json={"email": "ghost-x@example.com", "code": "123456"}
    )
    assert v.status_code == 400


async def test_code_mode_recovery_never_reaches_the_admin(
    client: httpx.AsyncClient,
    make_user: UserFactory,
    clock: Clock,
    settings: Settings,
    mails: list[tuple[str, str]],
) -> None:
    owner = await make_user(mode="code")
    await client.post(f"{API}/recovery/request", json={"email": owner.email})
    v = await client.post(
        f"{API}/recovery/verify", json={"email": owner.email, "code": _code(mails)}
    )
    out = v.json()
    assert out["mode"] == "code" and out["request_id"] is None and out["dk_by_code"]
    assert (
        _sql(settings, "SELECT count(*) FROM recovery_requests WHERE user_id = %s", owner.id)[0][0]
        == 0
    )
    new_key = auth_key("code mode new")
    body = {
        "reset_token": out["reset_token"],
        "auth_key": new_key,
        "kdf_salt": b64(os.urandom(16)),
        "kdf_params": KDF,
        "dk_by_password": b64(blob()),
    }
    assert (await client.post(f"{API}/recovery/reset", json=body)).status_code == 204
    assert (await client.post(f"{API}/recovery/reset", json=body)).status_code == 400  # token spent
    owner.password = new_key
    clock.tick()
    await login(client, owner, clock)


async def test_delete_me_removes_account_and_keys(
    client: httpx.AsyncClient, make_user: UserFactory, clock: Clock, settings: Settings
) -> None:
    u = await make_user()
    _sql(
        settings,
        "INSERT INTO sync_records (user_id, ciphertext, size) VALUES (%s, %s, 3)",
        u.id,
        b"abc",
    )
    token = await login(client, u, clock)
    denied = await client.request(
        "DELETE", f"{API}/me", json={"auth_key": auth_key("no")}, headers=bearer(token)
    )
    assert denied.status_code == 401
    ok = await client.request(
        "DELETE", f"{API}/me", json={"auth_key": u.password}, headers=bearer(token)
    )
    assert ok.status_code == 204
    for table in ("users", "wrapped_keys", "sync_records"):
        col = "id" if table == "users" else "user_id"
        assert _sql(settings, f"SELECT count(*) FROM {table} WHERE {col} = %s", u.id)[0][0] == 0  # noqa: S608
    assert (await client.get(f"{API}/me", headers=bearer(token))).status_code == 401
