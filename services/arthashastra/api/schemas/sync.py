"""Sync bodies. Every record is an opaque ciphertext: the server checks size, nothing else."""

from __future__ import annotations

import uuid
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

MAX_RECORDS = 500
MAX_RECORD_B64 = 90_000  # about 64 KB of ciphertext
MAX_SNAPSHOT_B64 = 40_000_000  # about 30 MB

Record = Annotated[str, Field(min_length=8, max_length=MAX_RECORD_B64)]


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PushIn(_In):
    device_id: uuid.UUID
    idempotency_key: str = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_\-]+$")
    records: list[Record] = Field(min_length=1, max_length=MAX_RECORDS)


class PushOut(BaseModel):
    seqs: list[int]
    replayed: bool


class PulledRecord(BaseModel):
    seq: int
    device_id: uuid.UUID | None
    ciphertext: str


class PullOut(BaseModel):
    records: list[PulledRecord]
    next_seq: int
    has_more: bool
    # Records up to this seq were folded into a snapshot. A device that is behind it must
    # download the snapshot first.
    snapshot_upto: int | None


class SnapshotIn(_In):
    upto_seq: int = Field(ge=1)
    ciphertext: str = Field(min_length=8, max_length=MAX_SNAPSHOT_B64)


class SnapshotOut(BaseModel):
    upto_seq: int
    ciphertext: str
