"""Inbox and Shortcut bodies. The inbox only ever carries ciphertext sealed to the user's key."""

from __future__ import annotations

import base64
import binascii
import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, AwareDatetime, BaseModel, ConfigDict, Field

MAX_ACK = 100


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _public_key(value: str) -> str:
    try:
        raw = base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError):
        raise ValueError("not base64") from None
    if len(raw) != 32:
        raise ValueError("a public key is 32 bytes")
    return value


class InboxKeyIn(_In):
    public_key: Annotated[str, Field(min_length=44, max_length=44), AfterValidator(_public_key)]


class InboxItemOut(BaseModel):
    id: uuid.UUID
    created_at: datetime
    ciphertext: str  # base64


class InboxOut(BaseModel):
    items: list[InboxItemOut]
    more: bool


class AckIn(_In):
    ids: list[uuid.UUID] = Field(min_length=1, max_length=MAX_ACK)


class AckOut(BaseModel):
    removed: int


class ShortcutIn(_In):
    sender: str = Field(min_length=1, max_length=32)
    body: str = Field(min_length=1, max_length=2000)
    received_at: AwareDatetime


class ShortcutOut(BaseModel):
    # queued: sealed and waiting for a device. duplicate: this message was already forwarded.
    # filtered, ignored: nothing to record (not a bank sender, a one time code, not a payment).
    # failed: could not be read; the text is sealed too, so a device can try again after an update.
    status: Literal["queued", "duplicate", "filtered", "ignored", "failed_queued", "failed"]
    reason: str | None = None
