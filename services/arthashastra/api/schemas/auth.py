"""Auth, session and device request and response models."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from arthashastra.security.passwords import MAX_LENGTH, MIN_LENGTH


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class LoginIn(_In):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=MAX_LENGTH)


class PendingOut(BaseModel):
    pending_token: str
    expires_in: int
    methods: list[Literal["totp", "recovery_code"]]


class SecondFactorIn(_In):
    pending_token: str = Field(min_length=1, max_length=4096)
    code: str = Field(
        min_length=1, max_length=64, description="6 digit TOTP code or a recovery code"
    )


class TokenOut(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"  # noqa: S105 - OAuth token type, not a secret
    expires_in: int
    recovery_codes_left: int | None = None


class PasswordResetIn(_In):
    email: str = Field(min_length=3, max_length=254)
    recovery_code: str = Field(min_length=1, max_length=64)
    new_password: str = Field(min_length=MIN_LENGTH, max_length=MAX_LENGTH)


class PasskeyOptionsOut(BaseModel):
    options: dict[str, Any]
    challenge_token: str


class PasskeyRegisterIn(_In):
    challenge_token: str = Field(min_length=1, max_length=4096)
    credential: dict[str, Any]
    name: str | None = Field(default=None, max_length=64)


class PasskeyRegisteredOut(BaseModel):
    id: uuid.UUID


class PasskeyAuthIn(_In):
    challenge_token: str = Field(min_length=1, max_length=4096)
    credential: dict[str, Any]


class MeOut(BaseModel):
    id: uuid.UUID
    email: str = Field(description="Masked, for example r***@example.com")
    created_at: datetime
    passkeys: int
    recovery_codes_left: int


class SessionOut(BaseModel):
    id: uuid.UUID
    auth_method: str
    created_at: datetime
    last_used_at: datetime
    expires_at: datetime
    current: bool


class DeviceIn(_In):
    name: str = Field(min_length=1, max_length=64)


class DeviceOut(BaseModel):
    id: uuid.UUID
    name: str
    device_token: str = Field(description="Shown once. Accepted by ingest routes only")
    created_at: datetime
