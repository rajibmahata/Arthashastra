"""Auth, session and device request and response models."""

from __future__ import annotations

import base64
import binascii
import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

MIN_MEMLIMIT = 8 * 1024 * 1024
MAX_MEMLIMIT = 1024 * 1024 * 1024


def _b64(value: str) -> bytes:
    try:
        return base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError):
        raise ValueError("Send base64 text") from None


def _auth_key(value: str) -> str:
    if len(_b64(value)) != 32:
        raise ValueError("auth_key must be 32 bytes in base64")
    return value


B64 = Annotated[
    str, Field(min_length=4, max_length=1400), AfterValidator(lambda v: (_b64(v), v)[1])
]
AuthKey = Annotated[str, Field(min_length=44, max_length=44), AfterValidator(_auth_key)]


class KdfParamsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    opslimit: int = Field(ge=1, le=10)
    memlimit: int = Field(ge=MIN_MEMLIMIT, le=MAX_MEMLIMIT)


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PreloginIn(_In):
    email: str = Field(min_length=3, max_length=254)


class PreloginOut(BaseModel):
    kdf_salt: str
    kdf_params: KdfParamsIn


class SignupIn(_In):
    email: str = Field(min_length=3, max_length=254)
    kdf_salt: B64
    kdf_params: KdfParamsIn
    auth_key: AuthKey
    dk_by_password: B64
    dk_by_admin: B64 | None = None
    dk_by_code: B64 | None = None
    recovery_mode: Literal["admin", "code"]


class SignupOut(BaseModel):
    user_id: uuid.UUID
    totp_secret: str
    otpauth_uri: str
    recovery_codes: list[str]
    role: str


class LoginIn(_In):
    email: str = Field(min_length=3, max_length=254)
    auth_key: AuthKey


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
    role: str = "user"
    recovery_mode: str = "admin"
    must_change_password: bool = False
    kdf_salt: str | None = None
    kdf_params: KdfParamsIn | None = None
    # kind -> base64 blob. Password sign-in: "password". Passkey sign-in: "passkey:<id>".
    wrapped_keys: dict[str, str] = {}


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
    role: str
    recovery_mode: str
    must_change_password: bool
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
    platform: Literal["android", "web", "ios"] = "android"


class DeviceListOut(BaseModel):
    """What the devices list shows. The name is the person's own label, decrypted for them only."""

    id: uuid.UUID
    name: str
    platform: str
    created_at: datetime
    last_seen_at: datetime | None


class DeviceOut(BaseModel):
    id: uuid.UUID
    name: str
    device_token: str = Field(description="Shown once. Accepted by ingest routes only")
    created_at: datetime


class PasswordChangeIn(_In):
    current_auth_key: AuthKey
    auth_key: AuthKey
    kdf_salt: B64
    kdf_params: KdfParamsIn
    dk_by_password: B64


class WrappedKeyIn(_In):
    blob: B64


class DeleteMeIn(_In):
    auth_key: AuthKey


class RecoveryRequestIn(_In):
    email: str = Field(min_length=3, max_length=254)


class RecoveryVerifyIn(_In):
    email: str = Field(min_length=3, max_length=254)
    code: str = Field(pattern=r"^[0-9]{6}$")


class RecoveryVerifiedOut(BaseModel):
    mode: Literal["admin", "code"]
    request_id: uuid.UUID | None = None
    status_token: str | None = None
    dk_by_code: str | None = None
    reset_token: str | None = None


class RecoveryStatusOut(BaseModel):
    status: str


class RecoveryResetIn(_In):
    reset_token: str = Field(min_length=1, max_length=4096)
    auth_key: AuthKey
    kdf_salt: B64
    kdf_params: KdfParamsIn
    dk_by_password: B64


class AdminRequestOut(BaseModel):
    id: uuid.UUID
    user: str
    status: str
    created_at: datetime
    expires_at: datetime


class AdminBlobOut(BaseModel):
    dk_by_admin: str


class AdminCompleteIn(_In):
    auth_key: AuthKey
    kdf_salt: B64
    kdf_params: KdfParamsIn
    dk_by_password: B64


class AdminUserOut(BaseModel):
    id: uuid.UUID
    email: str
    role: str
    status: str
    recovery_mode: str
    devices: int
    created_at: datetime
