"""CLI: revoke-access. No create-user or reset-password: the server never sees a password."""

from __future__ import annotations

import asyncio
from collections.abc import Iterator

import httpx
import pytest

from arthashastra import cli
from arthashastra.api.app import create_app

from .conftest import AppUser, Clock, make_settings

pytestmark = pytest.mark.integration


def _feed(monkeypatch: pytest.MonkeyPatch, inputs: list[str], secrets: list[str]) -> None:
    it_in: Iterator[str] = iter(inputs)
    monkeypatch.setattr(cli, "_input", lambda prompt: next(it_in))


def test_only_revoke_access_exists() -> None:
    for command in ("create-user", "reset-password", "requeue", "reparse"):
        with pytest.raises(SystemExit):
            cli.main([command])
    with pytest.raises(SystemExit):
        cli.main(["revoke-access", "--email", "someone@example.com"])


async def test_revoke_access(
    migrated: str,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    user: AppUser,
    clock: Clock,
) -> None:
    import psycopg

    from tests.soft_authenticator import SoftAuthenticator

    from .conftest import ORIGIN, RP_ID, bearer, login

    settings = make_settings(migrated)
    monkeypatch.setattr(cli, "get_settings", lambda: settings)
    app = create_app(settings)
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="https://testserver"
        ) as c:
            access = await login(c, user, clock)
            dev = await c.post("/api/v1/devices", json={"name": "Phone"}, headers=bearer(access))
            assert dev.status_code == 201
            r = await c.post("/api/v1/auth/webauthn/register/options", headers=bearer(access))
            auth = SoftAuthenticator(origin=ORIGIN, rp_id=RP_ID)
            r = await c.post(
                "/api/v1/auth/webauthn/register/verify",
                json={
                    "challenge_token": r.json()["challenge_token"],
                    "credential": auth.create(r.json()["options"]),
                },
                headers=bearer(access),
            )
            assert r.status_code == 201

            _feed(monkeypatch, [user.email], [])
            # the CLI runs its own event loop, so run it in a worker thread
            assert await asyncio.to_thread(cli.main, ["revoke-access"]) == 0
            out, _err = capsys.readouterr()
            assert "revoked" in out.lower()

            assert (await c.get("/api/v1/me", headers=bearer(access))).status_code == 401
            refresh = await c.post("/api/v1/auth/refresh")
            assert refresh.status_code == 401
            with psycopg.connect(settings.conninfo) as db:
                n_keys = db.execute(
                    "SELECT count(*) FROM webauthn_credentials WHERE user_id = %s", (user.id,)
                ).fetchone()
                n_dev = db.execute(
                    "SELECT count(*) FROM devices WHERE user_id = %s AND revoked_at IS NULL",
                    (user.id,),
                ).fetchone()
                actions = [
                    row[0]
                    for row in db.execute(
                        "SELECT action FROM audit_log WHERE user_id = %s", (user.id,)
                    )
                ]
            assert n_keys == (0,) and n_dev == (0,)
            assert "access_revoked" in actions
            # the password and TOTP still work
            await login(c, user, clock)
    finally:
        await app.state.engine.dispose()

    _feed(monkeypatch, ["ghost@example.com"], [])
    assert await asyncio.to_thread(cli.main, ["revoke-access"]) == 1
