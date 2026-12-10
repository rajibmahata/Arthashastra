"""Passkeys with a software authenticator: enrol, sign in alone (D3), wrong origin, no user
verification, replay and cross-user handles are rejected."""

from __future__ import annotations

from typing import Any

import httpx
import psycopg
import pytest

from arthashastra.config import Settings
from tests.soft_authenticator import SoftAuthenticator

from .conftest import ORIGIN, RP_ID, AppUser, Clock, UserFactory, bearer, login

pytestmark = pytest.mark.integration


async def _enrol(
    client: httpx.AsyncClient, access: str, auth: SoftAuthenticator, **kw: Any
) -> httpx.Response:
    r = await client.post("/api/v1/auth/webauthn/register/options", headers=bearer(access))
    assert r.status_code == 200, r.text
    body = r.json()
    opts = body["options"]
    assert opts["rp"]["id"] == RP_ID
    assert opts["authenticatorSelection"]["userVerification"] == "required"
    return await client.post(
        "/api/v1/auth/webauthn/register/verify",
        json={
            "challenge_token": body["challenge_token"],
            "credential": auth.create(opts, **kw),
            "name": "Laptop",
        },
        headers=bearer(access),
    )


async def _sign_in(client: httpx.AsyncClient, auth: SoftAuthenticator, **kw: Any) -> httpx.Response:
    r = await client.post("/api/v1/auth/webauthn/authenticate/options")
    assert r.status_code == 200
    body = r.json()
    assert body["options"]["userVerification"] == "required"
    assert body["options"].get("allowCredentials", []) == []
    return await client.post(
        "/api/v1/auth/webauthn/authenticate/verify",
        json={
            "challenge_token": body["challenge_token"],
            "credential": auth.get(body["options"], **kw),
        },
    )


async def test_register_and_sign_in(
    client: httpx.AsyncClient,
    user: AppUser,
    clock: Clock,
    settings: Settings,
) -> None:
    access = await login(client, user, clock)
    auth = SoftAuthenticator(origin=ORIGIN, rp_id=RP_ID)
    r = await _enrol(client, access, auth)
    assert r.status_code == 201, r.text

    me = (await client.get("/api/v1/me", headers=bearer(access))).json()
    assert me["passkeys"] == 1

    client.cookies.clear()
    r = await _sign_in(client, auth)
    assert r.status_code == 200, r.text
    token = r.json()["access_token"]
    assert "arthashastra_refresh" in client.cookies
    assert (await client.get("/api/v1/me", headers=bearer(token))).json()["id"] == str(user.id)
    sessions = (await client.get("/api/v1/sessions", headers=bearer(token))).json()
    assert any(s["auth_method"] == "passkey" and s["current"] for s in sessions)

    with psycopg.connect(settings.conninfo) as c:
        name_enc, count = c.execute(
            "SELECT name_enc, sign_count FROM webauthn_credentials WHERE user_id = %s", (user.id,)
        ).fetchone()  # type: ignore[misc]
        actions = [
            row[0]
            for row in c.execute("SELECT action FROM audit_log WHERE user_id = %s", (user.id,))
        ]
    assert b"Laptop" not in name_enc and count == 1
    assert "passkey_added" in actions and "passkey_login" in actions

    # the same credential cannot be enrolled twice
    again = await _enrol(client, access, auth)
    assert again.status_code == 400


async def test_wrong_origin_rejected(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    access = await login(client, user, clock)
    evil = SoftAuthenticator(origin="https://evil.example", rp_id=RP_ID)
    assert (await _enrol(client, access, evil)).status_code == 400
    good = SoftAuthenticator(origin=ORIGIN, rp_id=RP_ID)
    assert (await _enrol(client, access, good)).status_code == 201
    r = await _sign_in(client, good, origin="https://evil.example")
    assert r.status_code == 401


async def test_user_verification_required(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    access = await login(client, user, clock)
    auth = SoftAuthenticator(origin=ORIGIN, rp_id=RP_ID)
    assert (await _enrol(client, access, auth, uv=False)).status_code == 400
    assert (await _enrol(client, access, auth)).status_code == 201
    r = await _sign_in(client, auth, uv=False)
    assert r.status_code == 401


async def test_assertion_replay_rejected(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    """Replay is blocked by the challenge age check alone: this authenticator keeps its sign
    count at 0, so the library sign count check cannot catch the replay."""
    access = await login(client, user, clock)
    auth = SoftAuthenticator(origin=ORIGIN, rp_id=RP_ID, counter=False)
    assert (await _enrol(client, access, auth)).status_code == 201
    r = await client.post("/api/v1/auth/webauthn/authenticate/options")
    body = r.json()
    payload = {"challenge_token": body["challenge_token"], "credential": auth.get(body["options"])}
    first = await client.post("/api/v1/auth/webauthn/authenticate/verify", json=payload)
    assert first.status_code == 200
    with psycopg.connect(settings.conninfo) as c:
        row = c.execute(
            "SELECT sign_count FROM webauthn_credentials WHERE user_id = %s", (user.id,)
        ).fetchone()
    assert row is not None and row[0] == 0
    replay = await client.post("/api/v1/auth/webauthn/authenticate/verify", json=payload)
    assert replay.status_code == 401
    # a new challenge with the same zero-count authenticator still works
    second = await _sign_in(client, auth)
    assert second.status_code == 200


async def test_unknown_credential_and_wrong_user_handle(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    stranger = SoftAuthenticator(origin=ORIGIN, rp_id=RP_ID, user_handle=b"x" * 16)
    assert (await _sign_in(client, stranger)).status_code == 401
    access = await login(client, user, clock)
    auth = SoftAuthenticator(origin=ORIGIN, rp_id=RP_ID)
    assert (await _enrol(client, access, auth)).status_code == 201
    assert (await _sign_in(client, auth, user_handle=b"y" * 16)).status_code == 401
    r = await client.post(
        "/api/v1/auth/webauthn/authenticate/verify",
        json={"challenge_token": "bad", "credential": {"id": "x"}},
    )
    assert r.status_code == 401


async def test_register_challenge_bound_to_user(
    client: httpx.AsyncClient,
    make_user: UserFactory,
    clock: Clock,
) -> None:
    u1, u2 = await make_user(), await make_user()
    a1 = await login(client, u1, clock)
    a2 = await login(client, u2, clock)
    r = await client.post("/api/v1/auth/webauthn/register/options", headers=bearer(a1))
    body = r.json()
    auth = SoftAuthenticator(origin=ORIGIN, rp_id=RP_ID)
    r = await client.post(
        "/api/v1/auth/webauthn/register/verify",
        json={
            "challenge_token": body["challenge_token"],
            "credential": auth.create(body["options"]),
        },
        headers=bearer(a2),
    )
    assert r.status_code == 400
