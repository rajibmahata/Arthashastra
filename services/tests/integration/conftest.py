"""Integration fixtures: migrated real PostgreSQL, app with test keys, users created by the
same service signup uses. The first user of a database becomes admin, later ones need
allow_signup, which the settings fixture turns on."""

from __future__ import annotations

import base64
import os
import tempfile
import uuid
from collections.abc import AsyncIterator, Callable, Coroutine
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
import pyotp
import pytest
from fastapi import FastAPI
from pydantic import SecretStr

from arthashastra.api.app import create_app
from arthashastra.config import Settings
from arthashastra.db.migrate import upgrade_alembic
from arthashastra.db.session import make_engine, make_session_factory
from arthashastra.security import auth_service
from arthashastra.security.crypto import Keys

ORIGIN = "https://localhost:8443"
RP_ID = "localhost"


def auth_key(seed: str = "correct horse battery staple") -> str:
    """Stands for the auth_key a device derives. The server only ever sees this value."""
    import hashlib

    return base64.b64encode(hashlib.sha256(seed.encode()).digest()).decode()


PASSWORD = auth_key()


def blob(n: int = 73, *, version: int = 1) -> bytes:
    return bytes([version]) + os.urandom(n - 1)


def _key() -> SecretStr:
    return SecretStr(base64.b64encode(os.urandom(32)).decode())


_KEYS = {"master_key": _key(), "hmac_key": _key(), "jwt_key": _key()}


def make_settings(pg_url: str, **overrides: Any) -> Settings:
    values: dict[str, Any] = {
        "database_url": pg_url,
        "rate_limit_enabled": False,
        "rp_id": RP_ID,
        "rp_origin": ORIGIN,
        "_secrets_dir": None,
        **_KEYS,
        **overrides,
    }
    return Settings(**values)


@pytest.fixture(scope="session")
def migrated(pg_url: str) -> str:
    upgrade_alembic(Settings(database_url=pg_url, _secrets_dir=None))
    return pg_url


@pytest.fixture
def settings(migrated: str) -> Settings:
    return make_settings(migrated, allow_signup=True, shortcut_enabled=True)


@pytest.fixture
async def app(settings: Settings) -> AsyncIterator[FastAPI]:
    application = create_app(settings)
    yield application
    await application.state.engine.dispose()


@pytest.fixture
async def client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    # https base URL so the Secure refresh cookie is sent back like in a browser.
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="https://testserver"
    ) as c:
        yield c


@dataclass
class AppUser:
    id: uuid.UUID
    email: str
    password: str
    totp_secret: str
    recovery_codes: list[str]

    def totp(self, at: float) -> str:
        return pyotp.TOTP(self.totp_secret).at(at)


UserFactory = Callable[..., Coroutine[Any, Any, AppUser]]


@pytest.fixture
async def make_user(settings: Settings) -> AsyncIterator[UserFactory]:
    engine = make_engine(settings)
    factory = make_session_factory(engine)
    keys = Keys.from_settings(settings)

    async def _make(password: str = PASSWORD, *, mode: str = "admin") -> AppUser:
        email = f"User-{uuid.uuid4().hex[:10]}@Example.com"
        async with factory() as db:
            ctx = auth_service.Ctx(db=db, keys=keys, settings=settings, ip=None)
            created = await auth_service.create_user(
                ctx,
                email=email,
                auth_key=password,
                kdf_salt=os.urandom(16),
                kdf_params={"opslimit": 3, "memlimit": 64 * 1024 * 1024},
                dk_by_password=blob(),
                dk_by_admin=blob(81) if mode == "admin" else None,
                dk_by_code=blob() if mode == "code" else None,
                recovery_mode=mode,
            )
            await db.commit()
        return AppUser(
            created.user_id, email, password, created.totp_secret, created.recovery_codes
        )

    yield _make
    await engine.dispose()


@pytest.fixture
async def user(make_user: UserFactory) -> AppUser:
    return await make_user()


class Clock:
    """Controls the time used for TOTP checks so tests can move to the next 30 s step."""

    def __init__(self, start: float) -> None:
        self.now = start

    def __call__(self) -> float:
        return self.now

    def tick(self, seconds: float = 30) -> None:
        self.now += seconds


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> Clock:
    import time

    c = Clock(float(int(time.time() // 30) * 30 + 1))
    monkeypatch.setattr(auth_service, "epoch", c)
    return c


async def login(client: httpx.AsyncClient, u: AppUser, clock: Clock) -> str:
    """Full password + TOTP sign in. Returns the access token; refresh cookie is in the jar."""
    r = await client.post("/api/v1/auth/login", json={"email": u.email, "auth_key": u.password})
    assert r.status_code == 200, r.text
    clock.tick()
    r = await client.post(
        "/api/v1/auth/totp/verify",
        json={"pending_token": r.json()["pending_token"], "code": u.totp(clock.now)},
    )
    assert r.status_code == 200, r.text
    token: str = r.json()["access_token"]
    return token


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def own_temp(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A temp folder only this test uses, to check that a request leaves no file behind. In the
    shared one, Docker and other programs write files of their own at any moment."""
    folder = tmp_path / "temp"
    folder.mkdir()
    monkeypatch.setenv("TMPDIR", str(folder))
    monkeypatch.setattr(tempfile, "tempdir", str(folder))
    return folder
