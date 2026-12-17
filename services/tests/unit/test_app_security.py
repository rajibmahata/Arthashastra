"""App-level security settings: keys required in production, docs off, 503 without keys."""

from __future__ import annotations

import base64
import os

import httpx
import pytest
from pydantic import SecretStr

from arthashastra.api.app import create_app
from arthashastra.api.errors import _phrase
from arthashastra.config import Settings
from arthashastra.security import passwords, totp
from arthashastra.security.crypto import KeyConfigError

DB = "postgresql+psycopg://x:y@127.0.0.1:1/none"


def _k() -> SecretStr:
    return SecretStr(base64.b64encode(os.urandom(32)).decode())


def test_prod_refuses_to_start_without_keys() -> None:
    with pytest.raises(KeyConfigError, match="jwt_key"):
        create_app(
            Settings(
                database_url=DB, environment="prod", master_key=_k(), hmac_key=_k(), jwt_key=None
            )
        )


async def test_prod_has_no_docs() -> None:
    app = create_app(
        Settings(database_url=DB, environment="prod", master_key=_k(), hmac_key=_k(), jwt_key=_k())
    )
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://t") as c:
        assert (await c.get("/openapi.json")).status_code == 404
        assert (await c.get("/docs")).status_code == 404


async def test_dev_without_keys_answers_503_on_auth() -> None:
    app = create_app(Settings(database_url=DB, master_key=None, rate_limit_enabled=False))
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://t") as c:
        r = await c.post("/api/v1/auth/login", json={"email": "a@b.in", "password": "x"})
    assert r.status_code == 503
    assert r.headers["content-type"].startswith("application/problem+json")


def test_phrase_unknown_status() -> None:
    assert _phrase(404) == "Not Found"
    assert _phrase(799) == "Error"


def test_password_policy_bounds() -> None:
    with pytest.raises(passwords.PasswordPolicyError):
        passwords.check_policy("x" * (passwords.MAX_LENGTH + 1))
    passwords.check_policy("x" * passwords.MIN_LENGTH)


def test_totp_rejects_non_codes() -> None:
    secret = totp.new_secret()
    assert totp.match_step(secret, "12345a", now=0, last_step=None) is None
    assert totp.normalise_recovery_code(" AbCde-FGhij ") == "abcdefghij"


def test_prod_refuses_an_insecure_refresh_cookie() -> None:
    with pytest.raises(RuntimeError, match="COOKIE_SECURE"):
        create_app(
            Settings(
                database_url=DB,
                environment="prod",
                master_key=_k(),
                hmac_key=_k(),
                jwt_key=_k(),
                cookie_secure=False,
            )
        )
