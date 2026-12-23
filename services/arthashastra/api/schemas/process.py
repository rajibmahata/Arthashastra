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
    card_type: Literal["debit", "credit"] | None = None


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


class AccountHintOut(BaseModel):
    """Which account a statement belongs to, read from its header. Only the bank name and the
    last 4 digits ever leave the parser (hard rule 4)."""

    bank: str | None = Field(default=None, max_length=80)
    last4: str | None = Field(default=None, pattern=r"^\d{4}$")
    kind: Literal["bank", "card"] = "bank"


class StatementOut(BaseModel):
    account_hint: AccountHintOut = Field(default_factory=AccountHintOut)
    lines: list[StatementLineOut]
    period_from: date
    period_to: date
    # A file with several accounts (savings and a loan, say): the lines are the main
    # account, and the others are only counted so the owner is told what was left out.
    other_sections: int = Field(default=0, ge=0)
    other_lines: int = Field(default=0, ge=0)
    # The file was read as a card statement: an amount without a mark is a purchase.
    card: bool = False


class PaymentOut(StatementLineOut):
    """A line of the owner's own list, with the category its word stands for."""

    category_key: str | None = None


class PaymentsOut(BaseModel):
    lines: list[PaymentOut]
    period_from: date
    period_to: date


class DetectOut(BaseModel):
    kind: Literal["statement", "cas", "payments", "assets"]


class UserRuleIn(_In):
    id: str = Field(min_length=1, max_length=64)
    priority: int = Field(ge=0, le=100_000)
    flow_type: str = Field(max_length=32)
    category_key: str = Field(max_length=64)
    conditions: dict[str, Any]


class RulesSnapshot(_In):
    user_rules: list[UserRuleIn] = Field(default_factory=list, max_length=200)


class ClassifyItemIn(_In):
    """The minimal fields of a transaction. The device resolves ownership itself and sends
    the result, so the server never sees an account or payment ID."""

    ref: str = Field(min_length=1, max_length=64)  # the device's own handle, echoed back
    counterparty: str | None = Field(default=None, max_length=300)
    direction: Literal["debit", "credit"]
    amount_paise: int = Field(ge=0, le=10**13)
    mode: str = Field(default="other", max_length=16)
    codes: list[str] = Field(default_factory=list, max_length=20)
    counterparty_hmac: str = Field(default="", max_length=128)
    counterparty_kind: str | None = Field(default=None, max_length=16)
    own_payment_id_kind: Literal["card", "wallet", "upi"] | None = None
    counterparty_is_own_bank: bool = False
    day_of_month: int = Field(default=1, ge=1, le=31)
    recurring_kind: str | None = Field(default=None, max_length=16)
    same_amount_as_series: bool = False


class ClassifyIn(_In):
    transactions: list[ClassifyItemIn] = Field(min_length=1, max_length=MAX_MESSAGES)
    rules_snapshot: RulesSnapshot = Field(default_factory=RulesSnapshot)


class LabelOut(BaseModel):
    flow_type: str
    category_key: str
    confidence: float
    rule_id: str
    label_source: str
    merchant: str | None = None


class ClassifyResult(BaseModel):
    ref: str
    label: LabelOut | None


class ClassifyOut(BaseModel):
    results: list[ClassifyResult]


class TrainExample(_In):
    text: str = Field(max_length=200)  # normalised counterparty name
    mode: str = Field(max_length=16)
    direction: Literal["debit", "credit"] = "debit"
    amount_bucket: int = Field(ge=1, le=14)
    codes: list[str] = Field(default_factory=list, max_length=20)
    label: str = Field(max_length=64)


class TrainIn(_In):
    examples: list[TrainExample] = Field(min_length=1, max_length=20_000)


class TrainOut(BaseModel):
    trained: bool
    reason: str | None = None
    weights: dict[str, Any] | None = None
    eval_accuracy: float | None = None


class LlmIn(_In):
    purpose: Literal["classify"]
    masked_prompt: str = Field(min_length=1, max_length=4000)
    schema_: dict[str, Any] | None = Field(default=None, alias="schema")


class LlmOut(BaseModel):
    text: str
    input_tokens: int
    output_tokens: int


class InstrumentOut(BaseModel):
    key: str
    isin: str | None
    amfi: str | None
    name: str
    kind: Literal["mutual_fund", "equity", "bond", "nps"]


class HoldingOut(BaseModel):
    instrument_key: str
    folio_last4: str | None
    units: str  # exact decimal text
    nav: str
    value_paise: int
    as_of: str | None


class InvestmentTxnOut(BaseModel):
    instrument_key: str
    folio_last4: str | None
    date: str
    kind: str
    units: str | None
    amount_paise: int | None
    nav: str | None


class CasCheckOut(BaseModel):
    """A total printed in the statement against what was read (integer paise)."""

    label: str
    printed_paise: int
    read_paise: int


class CasOut(BaseModel):
    source: str
    cas_type: str | None
    period_from: str
    period_to: str
    instruments: list[InstrumentOut]
    holdings: list[HoldingOut]
    transactions: list[InvestmentTxnOut]
    # Rows the parser could not confirm; the owner is asked to check the statement.
    warning_count: int
    # Totals the statement prints, each against what was read. Empty when it prints none.
    checks: list[CasCheckOut] = []


class SheetOut(BaseModel):
    name: str
    header_row: int
    columns: list[str]


class ExcelMapping(_In):
    sheet: str = Field(max_length=100)
    header_row: int = Field(ge=1, le=100)
    columns: dict[str, str]
    default_kind: str = Field(default="other", max_length=16)


class AssetOut(BaseModel):
    name: str
    kind: str
    value_paise: int
    maturity_on: str | None
    premium_due_on: str | None
    emi_paise: int | None = None


class ExcelOut(BaseModel):
    """Without a mapping: sheets and a proposed mapping. With one: the assets read."""

    sheets: list[SheetOut] | None = None
    proposed: ExcelMapping | None = None
    assets: list[AssetOut] | None = None
    skipped: int = 0
    unread_sheets: list[str] = []
