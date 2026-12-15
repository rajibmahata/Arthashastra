"""Helpers for the ingest tests: a registered device and bank messages."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx

from .conftest import AppUser, Clock, bearer, login

URL = "/api/v1/ingest/sms"
SENDER = "VM-HDFCBK"


@dataclass
class Phone:
    id: uuid.UUID
    token: str
    user: AppUser
    access: str

    @property
    def auth(self) -> dict[str, str]:
        return bearer(self.token)


async def register(client: httpx.AsyncClient, user: AppUser, clock: Clock) -> Phone:
    access = await login(client, user, clock)
    r = await client.post("/api/v1/devices", json={"name": "Pixel"}, headers=bearer(access))
    assert r.status_code == 201, r.text
    return Phone(uuid.UUID(r.json()["id"]), r.json()["device_token"], user, access)


def message(n: int = 0, *, sender: str = SENDER, body: str | None = None) -> dict[str, str]:
    at = datetime(2026, 12, 1, 4, 30, tzinfo=UTC) + timedelta(minutes=n)
    return {
        "sender": sender,
        "body": body or f"Rs.{100 + n}.00 debited from A/c XX1234 to SHOPNAME{n}",
        "received_at": at.isoformat(),
    }


def batch(device_id: uuid.UUID, messages: list[dict[str, str]]) -> dict[str, Any]:
    return {"device_id": str(device_id), "idempotency_key": uuid.uuid4().hex, "messages": messages}
