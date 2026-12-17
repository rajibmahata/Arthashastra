"""ACS.2: login without a second factor cannot reach data endpoints.

Walks every route of the app. All except the explicit public list must reject: no token, a
pending token (password only), a device token, a token signed with another key and a
revoked session.
"""

from __future__ import annotations

import base64
import os
import uuid

import httpx
import jwt
from fastapi import FastAPI
from fastapi.routing import APIRoute, iter_route_contexts

from .conftest import AppUser, Clock, bearer, login

PREFIX = "/api/v1"
PUBLIC = {
    ("GET", "/health"),
    ("POST", "/auth/login"),
    ("POST", "/auth/totp/verify"),
    ("POST", "/auth/webauthn/authenticate/options"),
    ("POST", "/auth/webauthn/authenticate/verify"),
    ("POST", "/auth/refresh"),
    ("POST", "/auth/logout"),
    ("POST", "/auth/prelogin"),
    ("POST", "/auth/signup"),
    ("POST", "/recovery/request"),
    ("POST", "/recovery/verify"),
    ("GET", "/recovery/status"),
    ("POST", "/recovery/reset"),
}
# Ingest routes take a device token and nothing else (plan M3).
DEVICE_ROUTES: set[tuple[str, str]] = {
    ("POST", "/api/v1/shortcut/sms")
}  # device token, not a user session
# Framework routes (not APIRoute). Disabled when ENVIRONMENT=prod.
DOC_ROUTES = {"/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc"}


def protected_routes(app: FastAPI) -> list[tuple[str, str]]:
    """Every effective route, with router prefixes applied (FastAPI keeps included routers
    as nested objects, so app.routes alone would miss them)."""
    out: list[tuple[str, str]] = []
    for ctx in iter_route_contexts(app.routes):
        path = ctx.path
        assert path is not None, ctx
        if not isinstance(ctx.original_route, APIRoute):
            assert path in DOC_ROUTES, path
            continue
        assert path.startswith(PREFIX), path
        for method in sorted(ctx.methods or ()):
            key = (method, path.removeprefix(PREFIX))
            if key not in PUBLIC:
                out.append((method, path.replace("{", "").replace("}", "")))
    return out


async def _assert_rejected(
    client: httpx.AsyncClient, routes: list[tuple[str, str]], headers: dict[str, str]
) -> None:
    for method, path in routes:
        url = path
        for raw in (
            "session_id",
            "device_id",
            "credential_id",
            "request_id",
        ):
            url = url.replace(raw, str(uuid.uuid4()))
        r = await client.request(method, url, headers=headers, json={})
        assert r.status_code == 401, (method, path, r.status_code, r.text)
        assert r.headers["content-type"].startswith("application/problem+json")


async def test_2fa_required(
    app: FastAPI, client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    every = protected_routes(app)
    assert DEVICE_ROUTES <= set(every)
    routes = [r for r in every if r not in DEVICE_ROUTES]
    # the walk really covers the M1 and M2 data routes
    for expected in ("/api/v1/me", "/api/v1/sessions", "/api/v1/devices"):
        assert any(p == expected for _, p in routes), expected
    for method, path in (
        ("POST", "/keys/password"),
        ("PUT", "/keys/kind"),
        ("DELETE", "/me"),
        ("GET", "/admin/recovery"),
        ("POST", "/admin/recovery/request_id/approve"),
        ("GET", "/admin/recovery/request_id/blob"),
        ("POST", "/admin/recovery/request_id/complete"),
        ("GET", "/admin/users"),
    ):
        assert (method, PREFIX + path) in routes, (method, path)

    # 1. no token
    await _assert_rejected(client, every, {})

    # 2. pending token (password step only)
    r = await client.post(
        "/api/v1/auth/login", json={"email": user.email, "auth_key": user.password}
    )
    pending = r.json()["pending_token"]
    await _assert_rejected(client, every, bearer(pending))

    # 3. device token, created by a fully signed-in user
    access = await login(client, user, clock)
    r = await client.post("/api/v1/devices", json={"name": "Pixel"}, headers=bearer(access))
    assert r.status_code == 201, r.text
    await _assert_rejected(client, routes, bearer(r.json()["device_token"]))
    # a full sign-in is not a device token
    await _assert_rejected(client, sorted(DEVICE_ROUTES), bearer(access))

    # 4. an access token signed with another key
    forged = jwt.encode(
        jwt.decode(access, options={"verify_signature": False}),
        base64.b64encode(os.urandom(32)),
        algorithm="HS256",
    )
    await _assert_rejected(client, every, bearer(forged))

    # 5. alg=none
    unsigned = jwt.encode(
        jwt.decode(access, options={"verify_signature": False}), None, algorithm="none"
    )
    await _assert_rejected(client, every, bearer(unsigned))

    # the real access token works, then stops working once its session is logged out
    assert (await client.get("/api/v1/me", headers=bearer(access))).status_code == 200
    assert (await client.post("/api/v1/auth/logout")).status_code == 204
    await _assert_rejected(client, routes, bearer(access))


async def test_pending_token_only_works_on_second_step(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    r = await client.post(
        "/api/v1/auth/login", json={"email": user.email, "auth_key": user.password}
    )
    pending = r.json()["pending_token"]
    # not usable as a refresh token or passkey challenge
    r = await client.post(
        "/api/v1/auth/refresh", headers={"Cookie": f"arthashastra_refresh={pending}"}
    )
    assert r.status_code == 401
    r = await client.post(
        "/api/v1/auth/webauthn/authenticate/verify",
        json={"challenge_token": pending, "credential": {}},
    )
    assert r.status_code == 401
    # an access token is not accepted as a pending token
    access = await login(client, user, clock)
    clock.tick()
    r = await client.post(
        "/api/v1/auth/totp/verify",
        json={"pending_token": access, "code": user.totp(clock.now)},
    )
    assert r.status_code == 401
