"""CR-059: the server findings of the security review of 2026-12-22."""

from __future__ import annotations

import base64
import os
import uuid

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import func, select, update

from arthashastra.config import Settings
from arthashastra.db.models import User, WebauthnCredential, WrappedKey
from arthashastra.db.session import make_engine, make_session_factory
from arthashastra.notify import email as mailer
from arthashastra.security import auth_service, recovery
from arthashastra.security.crypto import Keys

from .conftest import AppUser, Clock, UserFactory, auth_key, bearer, blob, login
from .test_keys_recovery import API, KDF, _sql, b64

pytestmark = pytest.mark.integration


async def _role_of_new_account(settings: Settings, email: str, *, admin_exists: bool) -> str:
    """Role a signup gets. Runs in a transaction that is rolled back, so other tests keep their
    accounts and roles."""
    engine = make_engine(settings)
    try:
        async with make_session_factory(engine)() as db:
            await db.execute(update(User).values(role="user"))
            ctx = auth_service.Ctx(
                db=db, keys=Keys.from_settings(settings), settings=settings, ip=None
            )

            async def add(address: str) -> uuid.UUID:
                made = await auth_service.create_user(
                    ctx,
                    email=address,
                    auth_key=auth_key(),
                    kdf_salt=os.urandom(16),
                    kdf_params=KDF,
                    dk_by_password=blob(),
                    dk_by_admin=blob(81),
                    dk_by_code=None,
                    recovery_mode="admin",
                )
                return made.user_id

            other = await add(f"other-{uuid.uuid4().hex}@example.com")
            if admin_exists:
                await db.execute(update(User).where(User.id == other).values(role="admin"))
            new = await add(email)
            role = await db.scalar(select(User.role).where(User.id == new))
            await db.rollback()
            return str(role)
    finally:
        await engine.dispose()


async def test_signup_never_makes_a_second_admin(settings: Settings) -> None:
    """Signup does not prove who owns an email, so typing a listed one must not be enough."""
    email = f"boss-{uuid.uuid4().hex}@example.com"
    listed = settings.model_copy(update={"admin_emails": f"someone@example.com, {email}"})
    assert await _role_of_new_account(listed, email, admin_exists=True) == "user"
    assert await _role_of_new_account(listed, email, admin_exists=False) == "admin"
    assert await _role_of_new_account(listed, f"x{email}", admin_exists=False) == "user"


async def test_make_admin(settings: Settings, user: AppUser) -> None:
    engine = make_engine(settings)
    keys = Keys.from_settings(settings)
    try:
        async with make_session_factory(engine)() as db:
            await auth_service.make_admin(db, keys, email=user.email)
            assert await db.scalar(select(User.role).where(User.id == user.id)) == "admin"
            await db.rollback()
            with pytest.raises(auth_service.UserNotFound):
                await auth_service.make_admin(db, keys, email="ghost@example.com")
    finally:
        await engine.dispose()


@pytest.mark.parametrize("route", ["password", "delete"])
async def test_a_stolen_access_token_cannot_guess_the_password(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, route: str
) -> None:
    head = bearer(await login(client, user, clock))

    async def attempt(key: str) -> int:
        if route == "delete":
            r = await client.request("DELETE", f"{API}/me", json={"auth_key": key}, headers=head)
        else:
            body = {
                "current_auth_key": key,
                "auth_key": auth_key("new"),
                "kdf_salt": b64(os.urandom(16)),
                "kdf_params": KDF,
                "dk_by_password": b64(blob()),
            }
            r = await client.post(f"{API}/keys/password", json=body, headers=head)
        return r.status_code

    for n in range(auth_service.MAX_FAILED):
        assert await attempt(auth_key(f"guess {n}")) == 401
    assert await attempt(user.password) == 401  # locked: even the right one is refused now
    r = await client.post(
        f"{API}/auth/login", json={"email": user.email, "auth_key": user.password}
    )
    assert r.status_code == 401


async def test_a_disabled_account_is_out_at_once(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    head = bearer(await login(client, user, clock))
    device = await client.post(f"{API}/devices", json={"name": "Phone"}, headers=head)
    _sql(settings, "UPDATE users SET status = 'disabled' WHERE id = %s", user.id)
    assert (await client.get(f"{API}/me", headers=head)).status_code == 401
    assert (await client.post(f"{API}/auth/refresh")).status_code == 401
    sms = {"sender": "VM-HDFCBK", "body": "hello", "received_at": "2026-12-22T10:00:00+05:30"}
    r = await client.post(
        f"{API}/shortcut/sms", json=sms, headers=bearer(device.json()["device_token"])
    )
    assert r.status_code == 401
    r = await client.post(
        f"{API}/auth/login", json={"email": user.email, "auth_key": user.password}
    )
    clock.tick()
    r = await client.post(
        f"{API}/auth/totp/verify",
        json={"pending_token": r.json()["pending_token"], "code": user.totp(clock.now)},
    )
    assert r.status_code == 401


async def test_a_recovery_removes_passkeys(settings: Settings, make_user: UserFactory) -> None:
    owner = await make_user(mode="code")
    engine = make_engine(settings)
    keys = Keys.from_settings(settings)
    try:
        async with make_session_factory(engine)() as db:
            ctx = auth_service.Ctx(db=db, keys=keys, settings=settings, ip=None)
            db.add(
                WebauthnCredential(
                    user_id=owner.id, credential_id=os.urandom(16), public_key=b"k", sign_count=0
                )
            )
            db.add(WrappedKey(user_id=owner.id, kind="passkey:abc", blob=blob()))
            await db.flush()
            row = await db.get_one(User, owner.id)
            token = recovery.tokens.issue(
                keys.jwt,
                kind="recovery_reset",
                sub=str(owner.id),
                ttl_s=60,
                pwv=auth_service._password_version(row),
            )
            await recovery.reset_with_code(
                ctx,
                token,
                auth_key=auth_key("after"),
                kdf_salt=os.urandom(16),
                kdf_params=KDF,
                dk_by_password=blob(),
            )
            await db.flush()
            assert await auth_service.passkey_count(db, owner.id) == 0
            kinds = await db.scalars(select(WrappedKey.kind).where(WrappedKey.user_id == owner.id))
            assert sorted(kinds) == ["code", "password"]
            await db.rollback()
    finally:
        await engine.dispose()


async def test_recovery_code_is_mailed_after_the_answer(
    app: FastAPI, user: AppUser, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Waiting for the mail server would tell which emails have an account."""
    order: list[str] = []

    async def fake(_s: Settings, _to: str, _subject: str, _body: str) -> bool:
        order.append("mail")
        return True

    monkeypatch.setattr(mailer, "send_email", fake)

    async def watched(scope, receive, send):  # type: ignore[no-untyped-def]
        async def note(message):  # type: ignore[no-untyped-def]
            if message["type"] == "http.response.start":
                order.append("answer")
            await send(message)

        await app(scope, receive, note)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=watched), base_url="https://testserver"
    ) as c:
        r = await c.post(f"{API}/recovery/request", json={"email": user.email})
    assert r.status_code == 204 and order == ["answer", "mail"]


async def test_one_account_cannot_fill_the_server(
    app: FastAPI,
    client: httpx.AsyncClient,
    user: AppUser,
    clock: Clock,
    settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    head = bearer(await login(client, user, clock))
    device = (await client.post(f"{API}/devices", json={"name": "Phone"}, headers=head)).json()
    record = base64.b64encode(blob(600_00)).decode()

    async def push(key: str) -> httpx.Response:
        body = {"device_id": device["id"], "idempotency_key": key, "records": [record] * 10}
        return await client.post(f"{API}/sync/push", json=body, headers=head)

    monkeypatch.setattr(app.state.settings, "sync_quota_mb", 1)
    assert (await push("first-push")).status_code == 200
    full = await push("second-push")
    assert full.status_code == 413 and full.json()["type"].endswith("sync-quota")
    assert (await push("first-push")).json()["replayed"] is True  # a retry still gets its answer
    n = _sql(settings, "SELECT count(*) FROM sync_records WHERE user_id = %s", user.id)[0][0]
    assert n == 10

    monkeypatch.setattr(auth_service, "MAX_DEVICES", 1)
    more = await client.post(f"{API}/devices", json={"name": "Another"}, headers=head)
    assert more.status_code == 409


async def test_wrapped_keys_are_limited(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    head = bearer(await login(client, user, clock))
    codes = [
        (
            await client.put(f"{API}/keys/passkey:k{n}", json={"blob": b64(blob())}, headers=head)
        ).status_code
        for n in range(20)
    ]
    assert codes[:18] == [204] * 18 and codes[18:] == [409, 409]
    engine = make_engine(settings)
    async with make_session_factory(engine)() as db:
        held = await db.scalar(
            select(func.count()).select_from(WrappedKey).where(WrappedKey.user_id == user.id)
        )
    await engine.dispose()
    assert held == 20
