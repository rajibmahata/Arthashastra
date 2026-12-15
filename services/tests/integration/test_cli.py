"""CLI: create-user makes a user that can sign in; no secret reaches the logs (stderr)."""

from __future__ import annotations

import asyncio
import re
import uuid
from collections.abc import Iterator

import httpx
import psycopg
import pyotp
import pytest

from arthashastra import cli
from arthashastra.api.app import create_app
from arthashastra.db.migrate import ensure_procrastinate_schema

from .conftest import AppUser, Clock, make_settings

pytestmark = pytest.mark.integration

CODE_RE = re.compile(r"\b[a-z2-9]{5}-[a-z2-9]{5}\b")
SECRET_RE = re.compile(r"Setup key: ([A-Z2-7]+)")


def _feed(monkeypatch: pytest.MonkeyPatch, inputs: list[str], secrets: list[str]) -> None:
    it_in: Iterator[str] = iter(inputs)
    it_pw: Iterator[str] = iter(secrets)
    monkeypatch.setattr(cli, "_input", lambda prompt: next(it_in))
    monkeypatch.setattr(cli, "_getpass", lambda prompt: next(it_pw))


async def _sign_in(migrated: str, email: str, password: str, code: str) -> int:
    app = create_app(make_settings(migrated))
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="https://testserver"
        ) as c:
            r = await c.post("/api/v1/auth/login", json={"email": email, "password": password})
            if r.status_code != 200:
                return r.status_code
            r = await c.post(
                "/api/v1/auth/totp/verify",
                json={"pending_token": r.json()["pending_token"], "code": code},
            )
            return r.status_code
    finally:
        await app.state.engine.dispose()


def test_password_is_never_an_argument() -> None:
    with pytest.raises(SystemExit):
        cli.main(["create-user", "--password", "x"])
    with pytest.raises(SystemExit):
        cli.main(["create-user", "someone@example.com"])


def test_create_user_and_reset_password(
    migrated: str,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    clock: Clock,
) -> None:
    import asyncio

    settings = make_settings(migrated)
    monkeypatch.setattr(cli, "get_settings", lambda: settings)
    email = f"cli-{uuid.uuid4().hex[:8]}@example.com"
    password = "a long cli passphrase 1"
    _feed(monkeypatch, [email], [password, password])
    assert cli.main(["create-user"]) == 0
    out, err = capsys.readouterr()
    codes = CODE_RE.findall(out)
    m = SECRET_RE.search(out)
    assert m is not None and len(set(codes)) == 10
    secret = m.group(1)
    assert "otpauth://" not in err
    for s in (password, secret, *codes):
        assert s not in err, "secret in logs"
    assert password not in out
    assert "user_created" in err  # the log line was written, without secrets

    clock.tick()
    code = pyotp.TOTP(secret).at(clock.now)
    assert asyncio.run(_sign_in(migrated, email, password, code)) == 200

    # same email again is refused
    _feed(monkeypatch, [email], [password, password])
    assert cli.main(["create-user"]) == 1
    assert "already exists" in capsys.readouterr().err

    # reset-password
    new_pw = "another long passphrase"
    _feed(monkeypatch, [email], [new_pw, new_pw])
    assert cli.main(["reset-password"]) == 0
    out, err = capsys.readouterr()
    assert new_pw not in out + err
    clock.tick()
    assert asyncio.run(_sign_in(migrated, email, password, pyotp.TOTP(secret).at(clock.now))) == 401
    assert asyncio.run(_sign_in(migrated, email, new_pw, pyotp.TOTP(secret).at(clock.now))) == 200

    # unknown email
    _feed(monkeypatch, ["ghost@example.com"], [new_pw, new_pw])
    assert cli.main(["reset-password"]) == 1


def test_bad_input_is_refused(
    migrated: str, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(cli, "get_settings", lambda: make_settings(migrated))
    _feed(monkeypatch, ["x@example.com"], ["long enough password", "different password!"])
    assert cli.main(["create-user"]) == 1
    _feed(monkeypatch, ["x@example.com"], ["short", "short"])
    assert cli.main(["create-user"]) == 1
    _feed(monkeypatch, ["not-an-email"], ["long enough password", "long enough password"])
    assert cli.main(["create-user"]) == 1
    err = capsys.readouterr().err
    assert "do not match" in err and "at least 12" in err and "email" in err.lower()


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
            # the password and TOTP still work (reset-password is a separate command)
            await login(c, user, clock)
    finally:
        await app.state.engine.dispose()

    _feed(monkeypatch, ["ghost@example.com"], [])
    assert await asyncio.to_thread(cli.main, ["revoke-access"]) == 1


@pytest.mark.parametrize(
    ("command", "says"),
    [("requeue", "Queued 0 events"), ("reparse", "Queued 0 failed events")],
)
def test_queue_commands(
    migrated: str,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    command: str,
    says: str,
) -> None:
    settings = make_settings(migrated)
    monkeypatch.setattr(cli, "get_settings", lambda: settings)
    asyncio.run(ensure_procrastinate_schema(settings))  # the api does this at start
    # Leave nothing behind from other tests, so no job has to be written.
    with psycopg.connect(settings.conninfo, autocommit=True) as conn:
        conn.execute("UPDATE raw_events SET status = 'ignored', body_enc = NULL")
    assert cli.main([command]) == 0
    assert says in capsys.readouterr().out
