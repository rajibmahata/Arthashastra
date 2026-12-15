"""Schemas of /transactions, /review-queue and /rules."""

from __future__ import annotations

import re
import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator

from arthashastra.api.schemas.accounts import Label

Direction = Literal["debit", "credit"]
Mode = Literal[
    "upi", "imps", "neft", "rtgs", "nach", "ecs", "si", "pos", "ecom", "atm", "bill",
    "cheque", "internal", "other",
]  # fmt: skip
Status = Literal["parsed", "auto", "needs_review", "confirmed", "excluded"]
MAX_PAISE = 10**13  # 100 billion rupees, the same cap as the parsers
MONTH = re.compile(r"\d{4}-(0[1-9]|1[0-2])")


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TransactionOut(BaseModel):
    id: uuid.UUID
    account_id: uuid.UUID | None
    occurred_at: datetime
    amount_paise: int
    direction: Direction
    mode: str
    counterparty: str | None = Field(description="Masked when it is a UPI ID")
    flow_type: str | None
    category: str | None = Field(description="Category key such as spending.food_and_dining")
    confidence: float | None
    rule_id: str | None
    label_source: str | None
    status: Status
    notes: str | None


class TransactionPage(BaseModel):
    items: list[TransactionOut]
    next_cursor: uuid.UUID | None


class TransactionIn(_In):
    account_id: uuid.UUID | None = None
    occurred_at: AwareDatetime
    amount_paise: int = Field(gt=0, le=MAX_PAISE)
    direction: Direction
    mode: Mode = "other"
    counterparty: Label | None = None
    category: str = Field(min_length=3, max_length=64, description="A category key or id")
    notes: str | None = Field(default=None, max_length=500)

    @field_validator("occurred_at")
    @classmethod
    def _sane_year(cls, v: datetime) -> datetime:
        if not 2000 <= v.year <= 2100:
            raise ValueError("The year must be between 2000 and 2100")
        return v


class TransactionPatch(_In):
    category: str | None = Field(default=None, min_length=3, max_length=64)
    notes: str | None = Field(default=None, max_length=500)
    confirm: bool = False
    excluded: bool | None = None
    create_rule: bool = False


class TransactionResult(BaseModel):
    transaction: TransactionOut
    rule_id: uuid.UUID | None = None
    relabelled: int = 0


Conditions = dict[str, Any]


class RuleIn(_In):
    conditions: Conditions
    category: str = Field(min_length=3, max_length=64)
    priority: int = Field(default=100, ge=1, le=1000)
    apply: bool = True


class RulePatch(_In):
    conditions: Conditions | None = None
    category: str | None = Field(default=None, min_length=3, max_length=64)
    priority: int | None = Field(default=None, ge=1, le=1000)
    active: bool | None = None


class RuleOut(BaseModel):
    id: uuid.UUID
    conditions: Conditions
    category: str
    priority: int
    active: bool
    hits: int
    created_at: datetime


class RulePage(BaseModel):
    items: list[RuleOut]


class RuleCreated(BaseModel):
    rule: RuleOut
    relabelled: int


class PreviewIn(_In):
    conditions: Conditions
    category: str = Field(min_length=3, max_length=64)


class Preview(BaseModel):
    matches: int
    sample: list[TransactionOut]
