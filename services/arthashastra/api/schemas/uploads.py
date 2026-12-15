"""Uploads and reconciliation (docs/04-API.md)."""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel


class UploadOut(BaseModel):
    id: uuid.UUID
    kind: str
    status: str
    parsed_count: int
    error: str | None


class UploadCreated(UploadOut):
    new_count: int  # lines not seen in an earlier upload


class UnmatchedLine(BaseModel):
    transaction_id: uuid.UUID
    account_id: uuid.UUID
    occurred_at: datetime
    amount_paise: int
    direction: str


class Unreconciled(BaseModel):
    statement_only: list[UnmatchedLine]
    statement_only_total: int
    sms_only: list[UnmatchedLine]
    sms_only_total: int


class ValidationStatus(BaseModel):
    unreconciled: Unreconciled
