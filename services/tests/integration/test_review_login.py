"""The Google Play review account: one named account may use a fixed second step code (CR-057)."""

from __future__ import annotations

import httpx
import psycopg
import pytest
from pydantic import SecretStr, ValidationError

from arthashastra.config import Settings

from .conftest import AppUser, Clock

CODE = "482915730641"


def _set_role(settings: Settings, u: AppUser, role: str) -> None:
    # The first account in an empty database is an admin, so each test says which role it means.
    with psycopg.connect(settings.conninfo) as db:
        db.execute("UPDATE users SET role = %s WHERE id = %s", (role, u.id))


async def _sign_in(client: httpx.AsyncClient, u: AppUser, code: str) -> int:
    r = await client.post("/api/v1/auth/login", json={"email": u.email, "auth_key": u.password})
    assert r.status_code == 200, r.text
    pending = r.json()["pending_token"]
    r = await client.post("/api/v1/auth/totp/verify", json={"pending_token": pending, "code": code})
    return r.status_code


async def test_off_by_default(client: httpx.AsyncClient, user: AppUser, clock: Clock) -> None:
    assert await _sign_in(client, user, CODE) == 401


async def test_the_named_account_signs_in_with_the_code_every_time(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    _set_role(settings, user, "user")
    settings.review_email, settings.review_code = user.email.upper(), SecretStr(CODE)
    assert await _sign_in(client, user, CODE) == 200
    assert await _sign_in(client, user, CODE) == 200
    assert await _sign_in(client, user, "482915730640") == 401


async def test_other_accounts_cannot_use_the_code(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    _set_role(settings, user, "user")
    settings.review_email, settings.review_code = "reviewer@example.com", SecretStr(CODE)
    assert await _sign_in(client, user, CODE) == 401


async def test_an_admin_cannot_use_the_code(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    settings.review_email, settings.review_code = user.email, SecretStr(CODE)
    _set_role(settings, user, "admin")
    assert await _sign_in(client, user, CODE) == 401


@pytest.mark.parametrize("code", ["123456", "abcdefghijkl", "4829 1573 0641"])
def test_a_weak_code_stops_the_server_from_starting(code: str) -> None:
    with pytest.raises(ValidationError) as error:
        Settings(review_code=SecretStr(code))
    assert code not in str(error.value)  # a near miss must not reach the logs
