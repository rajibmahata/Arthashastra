"""ORM models (docs/03-DATA-MODEL.md, part B): accounts, wrapped keys, devices, ciphertext sync
records, recovery requests and audit. There is no table for transactions, merchants, balances or
holdings: the server never stores readable financial data (docs/12, AC-P2).

Column suffixes: ``_enc`` AES-256-GCM ciphertext (security.crypto), ``_hmac`` HMAC-SHA256
search key, ``_hash`` one-way hash. Every text, bytea and JSON column must be listed in the
schema scan test (tests/integration/test_pii_columns.py, ACS.1).
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    MetaData,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from uuid_utils.compat import uuid7

NAMING = {
    "ix": "ix_%(table_name)s_%(column_0_name)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING)


def _pk() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid7)


def _now() -> datetime:
    return datetime.now(UTC)


def _created() -> Mapped[datetime]:
    # Python default too, so the value is known after a flush without a reload.
    return mapped_column(
        DateTime(timezone=True), default=_now, server_default=func.now(), nullable=False
    )


def _user_fk() -> Mapped[uuid.UUID]:
    return mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint("recovery_mode IN ('admin', 'code')", name="recovery_mode"),
        CheckConstraint("role IN ('user', 'admin')", name="role"),
        CheckConstraint("status IN ('active', 'disabled')", name="status"),
    )

    id: Mapped[uuid.UUID] = _pk()
    email_enc: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    email_hmac: Mapped[bytes] = mapped_column(LargeBinary, nullable=False, unique=True)
    # argon2id of the auth_key the device derives from the password; the password never arrives.
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
    kdf_salt: Mapped[bytes | None] = mapped_column(LargeBinary)
    kdf_params: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    recovery_mode: Mapped[str] = mapped_column(
        String(8), nullable=False, default="admin", server_default="admin"
    )
    role: Mapped[str] = mapped_column(
        String(8), nullable=False, default="user", server_default="user"
    )
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="active", server_default="active"
    )
    must_change_password: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    totp_secret_enc: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    # Last accepted TOTP time step: a code for this or an earlier step is refused (no replay).
    totp_last_step: Mapped[int | None] = mapped_column(BigInteger)
    # Per-user data key wrapped by MASTER_KEY version key_version (envelope encryption).
    wrapped_data_key: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    key_version: Mapped[int] = mapped_column(Integer, nullable=False)
    failed_logins: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # Lockouts since the last full sign-in; each one doubles the lock time (migration 0003).
    lockout_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class WebauthnCredential(Base):
    __tablename__ = "webauthn_credentials"

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _user_fk()
    # Random handle chosen by the authenticator; not personal data, needed for lookup.
    credential_id: Mapped[bytes] = mapped_column(LargeBinary, nullable=False, unique=True)
    public_key: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    sign_count: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
    name_enc: Mapped[bytes | None] = mapped_column(LargeBinary)
    created_at: Mapped[datetime] = _created()
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Session(Base):
    """One sign-in. The refresh token rotates on every use; only hashes are stored."""

    __tablename__ = "sessions"

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _user_fk()
    refresh_hash: Mapped[bytes] = mapped_column(LargeBinary, nullable=False, unique=True)
    prev_refresh_hash: Mapped[bytes | None] = mapped_column(LargeBinary)
    auth_method: Mapped[str] = mapped_column(String(32), nullable=False)
    created_at: Mapped[datetime] = _created()
    last_used_at: Mapped[datetime] = _created()
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_reason: Mapped[str | None] = mapped_column(String(32))


class RecoveryCode(Base):
    __tablename__ = "recovery_codes"
    __table_args__ = (
        Index("uq_recovery_codes_user_id_code_hash", "user_id", "code_hash", unique=True),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _user_fk()
    code_hash: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()


class Device(Base):
    """Android companion. Its token is accepted by ingest routes only."""

    __tablename__ = "devices"

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _user_fk()
    name_enc: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    platform: Mapped[str] = mapped_column(
        String(16), nullable=False, default="android", server_default="android"
    )
    token_hash: Mapped[bytes] = mapped_column(LargeBinary, nullable=False, unique=True)
    created_at: Mapped[datetime] = _created()
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AuditLog(Base):
    """Append only (database trigger; only rows older than 2 years can be deleted, migration
    0006). No foreign key: entries outlive a deleted user."""

    __tablename__ = "audit_log"
    __table_args__ = (Index("ix_audit_log_user_id_created_at", "user_id", "created_at"),)

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    actor: Mapped[str] = mapped_column(String(32), nullable=False)
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    entity: Mapped[str | None] = mapped_column(String(64))
    entity_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    detail: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    ip_hmac: Mapped[bytes | None] = mapped_column(LargeBinary)
    created_at: Mapped[datetime] = _created()


RECOVERY_MODES = ("admin", "code")
ROLES = ("user", "admin")
USER_STATUSES = ("active", "disabled")
KEY_KINDS = ("password", "admin", "code")  # and "passkey:<credential id>"
RECOVERY_STATUSES = ("pending", "approved", "done", "rejected", "expired")
EMAIL_PURPOSES = ("recovery",)


def _check(sql: str, name: str) -> CheckConstraint:
    return CheckConstraint(sql, name=name)  # the naming convention adds ck_<table>_


class WrappedKey(Base):
    """A locked copy of the Data Key. Opaque to the server (docs/12 section 3)."""

    __tablename__ = "wrapped_keys"
    __table_args__ = (UniqueConstraint("user_id", "kind", name="uq_wrapped_keys_user_id_kind"),)

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _user_fk()
    kind: Mapped[str] = mapped_column(String(80), nullable=False)
    blob: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    created_at: Mapped[datetime] = _created()


class SyncRecord(Base):
    """One encrypted change record. The server sees size and time, never the content."""

    __tablename__ = "sync_records"
    __table_args__ = (Index("ix_sync_records_user_id_seq", "user_id", "seq"),)

    seq: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    device_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    ciphertext: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    size: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = _created()


class InboxKey(Base):
    """The public half of a user's inbox key pair. The private half is derived from the Data Key on
    the devices and never reaches the server."""

    __tablename__ = "inbox_keys"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    public_key: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    updated_at: Mapped[datetime] = _created()


class InboxItem(Base):
    """A result waiting for a device to collect it (iPhone Shortcut, docs/12). Sealed to the
    user's inbox public key: the server cannot read it. Removed when a device acknowledges it,
    or after 14 days."""

    __tablename__ = "inbox_items"
    __table_args__ = (
        Index("ix_inbox_items_user_id_created_at", "user_id", "created_at"),
        UniqueConstraint("user_id", "dedupe_hash", name="uq_inbox_items_user_id_dedupe_hash"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    # HMAC of the message hash under a server key: a resent message is stored once, and the value
    # cannot be turned back into the message.
    dedupe_hash: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    ciphertext: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    created_at: Mapped[datetime] = _created()


class SyncPush(Base):
    """Remembers an idempotency key so a retried push stores nothing twice."""

    __tablename__ = "sync_pushes"
    __table_args__ = (
        UniqueConstraint("user_id", "idempotency_key", name="uq_sync_pushes_user_id_key"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _user_fk()
    idempotency_key: Mapped[str] = mapped_column(String(64), nullable=False)
    first_seq: Mapped[int] = mapped_column(BigInteger, nullable=False)
    last_seq: Mapped[int] = mapped_column(BigInteger, nullable=False)
    created_at: Mapped[datetime] = _created()


class SyncSnapshot(Base):
    __tablename__ = "sync_snapshots"
    __table_args__ = (
        UniqueConstraint("user_id", "upto_seq", name="uq_sync_snapshots_user_id_upto_seq"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _user_fk()
    upto_seq: Mapped[int] = mapped_column(BigInteger, nullable=False)
    ciphertext: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    created_at: Mapped[datetime] = _created()


class RecoveryRequest(Base):
    __tablename__ = "recovery_requests"
    __table_args__ = (
        _check("status IN ('pending', 'approved', 'done', 'rejected', 'expired')", "status"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _user_fk()
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    email_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    approved_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class EmailCode(Base):
    """A 6 digit code sent by email. Only the hash is stored."""

    __tablename__ = "email_codes"

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _user_fk()
    purpose: Mapped[str] = mapped_column(String(16), nullable=False)
    code_hash: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    created_at: Mapped[datetime] = _created()


class LlmUsage(Base):
    """Token counts only. No prompt or answer is kept."""

    __tablename__ = "llm_usage"
    __table_args__ = (
        _check("input_tokens >= 0 AND output_tokens >= 0 AND cost_micro_usd >= 0", "counts"),
        Index("ix_llm_usage_user_id_created_at", "user_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _user_fk()
    input_tokens: Mapped[int] = mapped_column(Integer, nullable=False)
    output_tokens: Mapped[int] = mapped_column(Integer, nullable=False)
    cost_micro_usd: Mapped[int] = mapped_column(BigInteger, nullable=False)
    created_at: Mapped[datetime] = _created()
