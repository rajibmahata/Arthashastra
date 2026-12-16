"""Bodies of the stateless /process/* endpoints. Nothing here is ever stored or logged."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

MAX_MESSAGES = 500


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SmsIn(_In):
    sender: str = Field(max_length=32)
    body: str = Field(max_length=2000)
    received_at: AwareDatetime


class SmsBatchIn(_In):
    messages: list[SmsIn] = Field(min_length=1, max_length=MAX_MESSAGES)
    # Used by classification (M6); accepted now so the device contract does not change later.
    rules_snapshot: dict[str, Any] | None = None
    own_ids_hashes: list[str] = Field(default_factory=list, max_length=500)


class ParsedTxn(BaseModel):
    amount_paise: int
    direction: Literal["debit", "credit"]
    mode: str
    account_last4: str | None
    account_kind: Literal["bank", "card"]
    counterparty_raw: str | None
    ref_no: str | None
    balance_after_paise: int | None
    occurred_at: datetime
    codes: list[str]


class SmsResult(BaseModel):
    index: int
    status: Literal["parsed", "ignored", "failed", "filtered"]
    # An error code or a reason, never message text.
    reason: str | None = None
    transaction: ParsedTxn | None = None


class SmsBatchOut(BaseModel):
    results: list[SmsResult]


class StatementLineOut(BaseModel):
    """One statement line, classified by mode only. M6 adds labels."""

    index: int
    # A statement gives no time of day: noon IST of the date, which the device treats as a day.
    occurred_at: datetime
    narration: str
    amount_paise: int
    direction: Literal["debit", "credit"]
    balance_after_paise: int | None
    ref_no: str | None
    mode: str
    counterparty_raw: str | None
    codes: list[str]


class StatementOut(BaseModel):
    lines: list[StatementLineOut]
    period_from: date
    period_to: date
