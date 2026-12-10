"""Own accounts and payment IDs: request and response models.

No full account or card number gets in (hard rule 2, plan M2 D5 and D6). Error messages are
fixed texts and never contain the submitted value.
"""

from __future__ import annotations

import re
import unicodedata
import uuid
from datetime import datetime
from typing import Annotated, Literal, Self

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator

from arthashastra.api.schemas.common import Last4

AccountKind = Literal["bank", "card", "wallet", "loan", "demat"]
PaymentIdKind = Literal["upi", "card", "wallet"]
NEEDS_LAST4 = ("bank", "card")
LAST4_REQUIRED = "Enter the last 4 digits for a bank account or card"
LABEL_MAX = 64

# 5 digits in a row, also when split by a single space, dot, underscore, comma, colon, plus,
# slash or hyphen. The database has the same check on plain text columns.
_LONG_NUMBER = re.compile(r"\d(?:[ ._,:+/\-]?\d){4,}")
# the handle ends in a letter or digit, so a trailing dot cannot dodge the .npci check
_UPI = re.compile(r"[a-z0-9._\-]{1,100}@[a-z][a-z0-9.\-]{0,62}[a-z0-9]")
_MOBILE_WITH_COUNTRY = re.compile(r"91[6-9][0-9]{9}")


def _label(value: str) -> str:
    value = unicodedata.normalize("NFKC", value)
    if any(unicodedata.category(ch).startswith("C") for ch in value):
        raise ValueError("Remove control characters")
    value = " ".join(value.split())
    if not 1 <= len(value) <= LABEL_MAX:
        raise ValueError(f"Use 1 to {LABEL_MAX} characters")
    if _LONG_NUMBER.search(value):
        raise ValueError("Do not include account or card numbers. Use the last 4 digits only")
    return value


Label = Annotated[str, AfterValidator(_label)]


def _upi_id(value: str) -> str:
    if not _UPI.fullmatch(value):
        raise ValueError("Enter a UPI ID such as name@bank")
    local, _, handle = value.partition("@")
    # number@IFSC.ifsc.npci and the other .npci address forms carry account or card numbers.
    if handle.endswith(".npci"):
        raise ValueError("This UPI ID form holds an account number and is not accepted")
    # A mobile number is common in a UPI ID; anything longer is an account or card number.
    compact = re.sub(r"[._\-]", "", local)
    if re.fullmatch(r"[0-9]{10}", compact) and compact[0] not in "6789":
        raise ValueError("A 10 digit UPI ID must be a mobile number")
    for run in re.findall(r"[0-9]{11,}", compact):
        if not _MOBILE_WITH_COUNTRY.fullmatch(run):
            raise ValueError("This UPI ID holds an account or card number and is not accepted")
    return value


def payment_value(kind: str, value: str) -> str:
    """Validated, canonical (lower case) form of a payment ID value for its kind."""
    value = value.strip().lower()
    four_digits = re.fullmatch(r"[0-9]{4}", value) is not None
    if kind == "card":
        if not four_digits:
            raise ValueError("For a card enter the last 4 digits only")
        return value
    if kind == "wallet" and "@" not in value:
        if not four_digits:
            raise ValueError("For a wallet enter its UPI ID or the last 4 digits")
        return value
    return _upi_id(value)


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AccountIn(_In):
    kind: AccountKind
    institution: Label
    last4: Last4 | None = None
    display_name: Label | None = None
    is_own: bool = True

    @model_validator(mode="after")
    def _last4_for_bank_and_card(self) -> Self:
        if self.kind in NEEDS_LAST4 and self.last4 is None:
            raise ValueError(LAST4_REQUIRED)
        return self


class AccountPatch(_In):
    """Only the fields sent are changed. ``null`` clears last4 or display_name."""

    institution: Label | None = None
    last4: Last4 | None = None
    display_name: Label | None = None
    is_own: bool | None = None

    @model_validator(mode="after")
    def _required_stay_set(self) -> Self:
        for name in ("institution", "is_own"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be empty")
        return self


class PaymentIdIn(_In):
    kind: PaymentIdKind
    value: str = Field(min_length=1, max_length=170)
    account_id: uuid.UUID | None = None

    @model_validator(mode="after")
    def _value_fits_kind(self) -> Self:
        self.value = payment_value(self.kind, self.value)
        return self


class PaymentIdPatch(_In):
    """Only the fields sent are changed. ``account_id: null`` unlinks the account."""

    value: str | None = Field(default=None, min_length=1, max_length=170)
    account_id: uuid.UUID | None = None


class AccountOut(BaseModel):
    id: uuid.UUID
    kind: AccountKind
    institution: str
    last4_masked: str | None = Field(description="For example xx1234")
    display_name: str | None
    is_own: bool
    created_at: datetime
    updated_at: datetime


class PaymentIdOut(BaseModel):
    id: uuid.UUID
    kind: PaymentIdKind
    value_masked: str = Field(description="For example n***@okhdfc or xx4321")
    account_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime


class AccountPage(BaseModel):
    items: list[AccountOut]
    next_cursor: uuid.UUID | None


class PaymentIdPage(BaseModel):
    items: list[PaymentIdOut]
    next_cursor: uuid.UUID | None
