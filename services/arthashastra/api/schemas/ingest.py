"""Ingest contracts (docs/04-API.md). Validation errors never repeat message text."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
)

MAX_MESSAGES = 500


def _utf8(value: str) -> str:
    # JSON can carry half of a surrogate pair, which cannot be stored.
    try:
        value.encode()
    except UnicodeEncodeError:
        raise ValueError("text is not valid Unicode") from None
    return value


def _sensible(value: datetime) -> datetime:
    if not 2000 <= value.year <= 2100:
        raise ValueError("received_at is out of range")
    return value


Sender = Annotated[str, StringConstraints(min_length=1, max_length=64), AfterValidator(_utf8)]
Body = Annotated[str, StringConstraints(min_length=1, max_length=4000), AfterValidator(_utf8)]


class SmsMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sender: Sender
    body: Body
    received_at: Annotated[AwareDatetime, AfterValidator(_sensible)]


class SmsBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    device_id: uuid.UUID
    idempotency_key: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9._:-]{1,64}$")]
    messages: Annotated[list[SmsMessage], Field(min_length=1, max_length=MAX_MESSAGES)]


class IngestCounts(BaseModel):
    accepted: int
    duplicate: int
    rejected_sender: int
    rejected_otp: int
