"""ORM models (docs/03-DATA-MODEL.md). M1 owns the auth and security tables (ADR 002),
M2 the rest (migrations 0004 and 0005).

Ownership (plan M2 D8): a reference between user rows is a composite foreign key on
(user_id, id). Categories can be shared (user_id NULL), so references to them are checked by
the require_same_owner trigger of migration 0004. Instruments are public reference data and
have no owner.

Column suffixes: ``_enc`` AES-256-GCM ciphertext (security.crypto), ``_hmac`` HMAC-SHA256
search key, ``_hash`` one-way hash. Every text, bytea and JSON column must be listed in the
schema scan test (tests/integration/test_pii_columns.py, ACS.1).
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    LargeBinary,
    MetaData,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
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

    id: Mapped[uuid.UUID] = _pk()
    email_enc: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    email_hmac: Mapped[bytes] = mapped_column(LargeBinary, nullable=False, unique=True)
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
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


# ---------------------------------------------------------------- M2 enums

ACCOUNT_KINDS = ("bank", "card", "wallet", "loan", "demat")
PAYMENT_ID_KINDS = ("upi", "card", "wallet")
EVENT_SOURCES = ("sms", "statement", "manual", "shortcut", "cas", "excel")
EVENT_STATUSES = ("received", "parsed", "parse_failed", "ignored")
UPLOAD_KINDS = ("statement", "cas", "excel")
UPLOAD_STATUSES = ("processing", "done", "failed")
PARTY_KINDS = (
    "merchant",
    "person",
    "own",
    "bank",
    "nbfc",
    "amc",
    "rta",
    "broker",
    "insurer",
    "govt",
)
DIRECTIONS = ("debit", "credit")
MODES = (
    "upi",
    "imps",
    "neft",
    "rtgs",
    "nach",
    "ecs",
    "si",
    "pos",
    "ecom",
    "atm",
    "bill",
    "cheque",
    "internal",
    "other",
)
FLOW_TYPES = ("income", "spending", "emi", "investment", "transfer_person", "own_move", "refund")
LABEL_SOURCES = ("user", "ownership", "structural", "recurrence", "directory", "ml", "llm")
TXN_STATUSES = ("parsed", "auto", "needs_review", "confirmed", "excluded")
RULE_LAYERS = (
    "user",
    "ownership",
    "structural",
    "recurrence",
    "directory",
    "ml",
    "llm",
    "review",
)
RULE_CREATORS = ("system", "user")
SERIES_KINDS = ("emi", "sip", "subscription", "rent", "bill", "insurance", "salary", "other")
INTERVALS = ("weekly", "monthly", "quarterly", "yearly")
MANUAL_SOURCES = ("excel", "manual")
INSTRUMENT_KINDS = ("mf", "equity", "etf", "bond")
HOLDING_SOURCES = ("cams", "kfin", "nsdl", "cdsl")
INVESTMENT_KINDS = ("purchase", "sip", "redemption", "switch", "dividend")
ASSET_KINDS = ("fd", "rd", "ppf", "epf", "nps", "gold", "insurance", "other")
ALERT_STATUSES = ("pending", "sent", "dismissed", "snoozed")
CHAT_ROLES = ("system", "user", "assistant", "tool")
LLM_PURPOSES = ("classify", "chat", "report")

# Full account numbers never sit in a plain column: no 5 digits in a row, also when split by
# a space, dot, underscore, comma, colon, plus, slash or hyphen (plan M2 D6).
_NO_LONG_NUMBER = "!~ '[0-9]([ ._,:+/-]?[0-9]){4}'"
# Error columns hold codes only, never message text (D3).
_ERROR_CODE = "error ~ '^[a-z0-9_.]{1,64}$'"
# rule_id is a stable key: a system rule key, a user rule id or a model version (D7).
_RULE_ID = "rule_id ~ '^[A-Za-z0-9._:-]{1,64}$'"


# ---------------------------------------------------------------- M2 helpers


def _enum(column: str, values: tuple[str, ...]) -> CheckConstraint:
    allowed = ", ".join(f"'{v}'" for v in values)
    return CheckConstraint(f'"{column}" IN ({allowed})', name=column)


def _check(sql: str, name: str) -> CheckConstraint:
    return CheckConstraint(sql, name=name)


def _owner() -> Mapped[uuid.UUID]:
    """user_id without its own index: another index of the table already starts with it."""
    return mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )


def _shared_owner() -> Mapped[uuid.UUID | None]:
    """NULL = system or shared row, visible to every user."""
    return mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"))


def _ref(*, nullable: bool = True) -> Mapped[Any]:
    return mapped_column(UUID(as_uuid=True), nullable=nullable)


def _same_user(
    table: str, column: str, target: str, *, ondelete: str | None = None
) -> ForeignKeyConstraint:
    return ForeignKeyConstraint(
        ["user_id", column],
        [f"{target}.user_id", f"{target}.id"],
        name=f"fk_{table}_{column}_{target}",
        ondelete=ondelete,
    )


def _target(table: str) -> UniqueConstraint:
    """Referenced side of a composite (user_id, id) foreign key."""
    return UniqueConstraint("user_id", "id", name=f"uq_{table}_user_id_id")


def _updated() -> Mapped[datetime]:
    return mapped_column(
        DateTime(timezone=True),
        default=_now,
        server_default=func.now(),
        onupdate=_now,
        nullable=False,
    )


def _flag(default: bool) -> Mapped[bool]:
    return mapped_column(
        Boolean, nullable=False, default=default, server_default=text(str(default).lower())
    )


def _paise(*, nullable: bool = False) -> Mapped[Any]:
    return mapped_column(BigInteger, nullable=nullable)


def _bytes(*, nullable: bool = False) -> Mapped[Any]:
    return mapped_column(LargeBinary, nullable=nullable)


def _str(length: int, *, nullable: bool = False) -> Mapped[Any]:
    return mapped_column(String(length), nullable=nullable)


# ---------------------------------------------------------------- M2 tables


class Account(Base):
    __tablename__ = "accounts"
    __table_args__ = (
        _enum("kind", ACCOUNT_KINDS),
        _check(f"institution {_NO_LONG_NUMBER}", "institution_digits"),
        _check("(last4_enc IS NULL) = (last4_hmac IS NULL)", "last4_pair"),
        _check("kind NOT IN ('bank', 'card') OR last4_enc IS NOT NULL", "last4_required"),
        _target("accounts"),
        Index(
            "uq_accounts_identity",
            "user_id",
            "kind",
            text("lower(institution)"),
            "last4_hmac",
            unique=True,
            postgresql_nulls_not_distinct=True,
        ),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    kind: Mapped[str] = _str(16)
    institution: Mapped[str] = _str(64)
    last4_enc: Mapped[bytes | None] = _bytes(nullable=True)
    last4_hmac: Mapped[bytes | None] = _bytes(nullable=True)
    display_name_enc: Mapped[bytes | None] = _bytes(nullable=True)
    is_own: Mapped[bool] = _flag(True)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class PaymentId(Base):
    __tablename__ = "payment_ids"
    __table_args__ = (
        _enum("kind", PAYMENT_ID_KINDS),
        _same_user("payment_ids", "account_id", "accounts"),
        Index("uq_payment_ids_value", "user_id", "kind", "value_hmac", unique=True),
        Index("ix_payment_ids_user_id_account_id", "user_id", "account_id"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    account_id: Mapped[uuid.UUID | None] = _ref()
    kind: Mapped[str] = _str(16)
    value_enc: Mapped[bytes] = _bytes()
    value_hmac: Mapped[bytes] = _bytes()
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class RawEvent(Base):
    __tablename__ = "raw_events"
    __table_args__ = (
        _enum("source", EVENT_SOURCES),
        _enum("status", EVENT_STATUSES),
        _check(_ERROR_CODE, "error_code"),
        _check(
            "body_enc IS NULL OR status IN ('received', 'parse_failed')",
            "body_only_while_unparsed",
        ),
        _target("raw_events"),
        UniqueConstraint("user_id", "body_hmac", name="uq_raw_events_user_id_body_hmac"),
        Index("ix_raw_events_user_id_status_received_at", "user_id", "status", "received_at"),
        # housekeeping: bodies stored more than 30 days ago (plan M3 D7)
        Index(
            "ix_raw_events_created_at_with_body",
            "created_at",
            postgresql_where=text("body_enc IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    source: Mapped[str] = _str(16)
    sender: Mapped[str | None] = _str(32, nullable=True)
    body_enc: Mapped[bytes | None] = _bytes(nullable=True)
    body_hmac: Mapped[bytes] = _bytes()
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = _str(16)
    error: Mapped[str | None] = _str(64, nullable=True)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class Upload(Base):
    __tablename__ = "uploads"
    __table_args__ = (
        _enum("kind", UPLOAD_KINDS),
        _enum("status", UPLOAD_STATUSES),
        _check(_ERROR_CODE, "error_code"),
        _check("parsed_count >= 0", "parsed_count"),
        Index("ix_uploads_user_id_created_at", "user_id", "created_at"),
        Index("ix_uploads_user_id_sha256", "user_id", "sha256"),
        _same_user("uploads", "account_id", "accounts"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    kind: Mapped[str] = _str(16)
    filename_enc: Mapped[bytes] = _bytes()
    sha256: Mapped[bytes] = _bytes()
    status: Mapped[str] = _str(16)
    parsed_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    error: Mapped[str | None] = _str(64, nullable=True)
    # Statement uploads only: what reconciliation compares (migration 0008).
    account_id: Mapped[uuid.UUID | None] = _ref()
    period_from: Mapped[date | None] = mapped_column(Date)
    period_to: Mapped[date | None] = mapped_column(Date)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class Counterparty(Base):
    __tablename__ = "counterparties"
    __table_args__ = (
        _enum("kind", PARTY_KINDS),
        _target("counterparties"),
        UniqueConstraint("user_id", "name_hmac", name="uq_counterparties_user_id_name_hmac"),
        Index("ix_counterparties_user_id_normalized_hmac", "user_id", "normalized_hmac"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    kind: Mapped[str] = _str(16)
    name_enc: Mapped[bytes] = _bytes()
    name_hmac: Mapped[bytes] = _bytes()
    normalized_hmac: Mapped[bytes] = _bytes()
    display_alias_enc: Mapped[bytes | None] = _bytes(nullable=True)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class Category(Base):
    __tablename__ = "categories"
    __table_args__ = (
        _enum("flow_type", FLOW_TYPES),
        _check("level BETWEEN 1 AND 3", "level"),
        _check("(level = 1) = (parent_id IS NULL)", "parent"),
        _check("level > 1 OR user_id IS NULL", "level1_is_system"),
        _check("is_system = (user_id IS NULL)", "is_system"),
        _check("(key IS NULL) = (user_id IS NOT NULL)", "key_is_system"),
        UniqueConstraint("key", name="uq_categories_key"),
        Index("ix_categories_user_id_parent_id", "user_id", "parent_id"),
        Index(
            "uq_categories_user_name",
            "user_id",
            "parent_id",
            text("lower(name)"),
            unique=True,
            postgresql_where=text("user_id IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID | None] = _shared_owner()
    parent_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("categories.id")
    )
    level: Mapped[int] = mapped_column(Integer, nullable=False)
    key: Mapped[str | None] = _str(64, nullable=True)
    name: Mapped[str] = _str(64)
    flow_type: Mapped[str] = _str(16)
    is_system: Mapped[bool] = _flag(False)
    sort: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    active: Mapped[bool] = _flag(True)
    seed_version: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class Rule(Base):
    __tablename__ = "rules"
    __table_args__ = (
        _enum("layer", RULE_LAYERS),
        _enum("created_by", RULE_CREATORS),
        _check("(created_by = 'system') = (user_id IS NULL)", "creator"),
        _check("(key IS NULL) = (user_id IS NOT NULL)", "key_is_system"),
        _check("hits >= 0", "hits"),
        UniqueConstraint("key", name="uq_rules_key"),
        Index("ix_rules_user_id_layer_priority", "user_id", "layer", "priority"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID | None] = _shared_owner()
    key: Mapped[str | None] = _str(64, nullable=True)
    priority: Mapped[int] = mapped_column(Integer, nullable=False)
    layer: Mapped[str] = _str(16)
    conditions: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    action: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    created_by: Mapped[str] = _str(16)
    active: Mapped[bool] = _flag(True)
    hits: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0, server_default="0")
    seed_version: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class MerchantDirectory(Base):
    __tablename__ = "merchant_directory"
    __table_args__ = (
        _enum("kind", PARTY_KINDS),
        _check("(key IS NULL) = (user_id IS NOT NULL)", "key_is_system"),
        # no user entries until there is code that writes them (ADR 005)
        _check("user_id IS NULL", "system_only"),
        UniqueConstraint("key", name="uq_merchant_directory_key"),
        Index("ix_merchant_directory_user_id_pattern", "user_id", "pattern"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID | None] = _shared_owner()
    key: Mapped[str | None] = _str(64, nullable=True)
    pattern: Mapped[str] = _str(64)
    normalized_name: Mapped[str] = _str(64)
    # NULL for banks and NBFCs: they tell the rules what the payee is, not what to label.
    category_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("categories.id")
    )
    kind: Mapped[str] = _str(16)
    active: Mapped[bool] = _flag(True)
    seed_version: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class RecurringSeries(Base):
    __tablename__ = "recurring_series"
    __table_args__ = (
        _enum("kind", SERIES_KINDS),
        _enum("interval", INTERVALS),
        _check("amount_typical_paise > 0", "amount"),
        _check("amount_tolerance_pct >= 0", "tolerance"),
        _check("day_of_period BETWEEN 1 AND 366", "day_of_period"),
        _same_user("recurring_series", "counterparty_id", "counterparties"),
        _target("recurring_series"),
        Index("ix_recurring_series_user_id_active_next_due_on", "user_id", "active", "next_due_on"),
        Index("ix_recurring_series_user_id_counterparty_id", "user_id", "counterparty_id"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    counterparty_id: Mapped[uuid.UUID | None] = _ref()
    kind: Mapped[str] = _str(16)
    interval: Mapped[str] = _str(16)
    amount_typical_paise: Mapped[int] = _paise()
    amount_tolerance_pct: Mapped[Decimal] = mapped_column(
        Numeric(5, 2), nullable=False, default=0, server_default="0"
    )
    day_of_period: Mapped[int | None] = mapped_column(Integer)
    next_due_on: Mapped[date | None] = mapped_column(Date)
    last_seen_on: Mapped[date | None] = mapped_column(Date)
    active: Mapped[bool] = _flag(True)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class Transaction(Base):
    __tablename__ = "transactions"
    __table_args__ = (
        _check("amount_paise > 0", "amount"),
        _enum("direction", DIRECTIONS),
        _enum("mode", MODES),
        _enum("flow_type", FLOW_TYPES),
        _enum("label_source", LABEL_SOURCES),
        _enum("status", TXN_STATUSES),
        _check("confidence BETWEEN 0 AND 1", "confidence"),
        _check(_RULE_ID, "rule_id"),
        # No silent classification (hard rule 4).
        _check(
            "(flow_type IS NULL AND category_id IS NULL AND subcategory_id IS NULL) OR "
            "(rule_id IS NOT NULL AND confidence IS NOT NULL AND label_source IS NOT NULL)",
            "provenance",
        ),
        _same_user("transactions", "account_id", "accounts"),
        _same_user("transactions", "counterparty_id", "counterparties"),
        _same_user("transactions", "recurring_id", "recurring_series"),
        _target("transactions"),
        Index("ix_transactions_user_id_occurred_at", "user_id", "occurred_at", "id"),
        Index("ix_transactions_user_id_flow_type", "user_id", "flow_type", "occurred_at"),
        Index("ix_transactions_user_id_category_id", "user_id", "category_id", "occurred_at"),
        Index("ix_transactions_user_id_subcategory_id", "user_id", "subcategory_id"),
        Index("ix_transactions_user_id_status", "user_id", "status", "occurred_at"),
        Index(
            "ix_transactions_user_id_counterparty_id",
            "user_id",
            "counterparty_id",
            "occurred_at",
        ),
        Index(
            "ix_transactions_review_amount",
            "user_id",
            "amount_paise",
            postgresql_where=text("status = 'needs_review'"),
        ),
        # dedup keys of docs/05
        Index(
            "ix_transactions_dedup",
            "user_id",
            "account_id",
            "amount_paise",
            "direction",
            "occurred_at",
        ),
        Index("ix_transactions_user_id_ref_no_hmac", "user_id", "ref_no_hmac"),
        Index(
            "uq_transactions_reference",
            "user_id",
            "account_id",
            "direction",
            "amount_paise",
            "ref_no_hmac",
            unique=True,
            postgresql_where=text("ref_no_hmac IS NOT NULL AND account_id IS NOT NULL"),
        ),
        Index("ix_transactions_user_id_recurring_id", "user_id", "recurring_id"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    account_id: Mapped[uuid.UUID | None] = _ref()
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    amount_paise: Mapped[int] = _paise()
    direction: Mapped[str] = _str(8)
    mode: Mapped[str] = _str(16)
    counterparty_id: Mapped[uuid.UUID | None] = _ref()
    ref_no_hmac: Mapped[bytes | None] = _bytes(nullable=True)
    balance_after_paise: Mapped[int | None] = _paise(nullable=True)
    flow_type: Mapped[str | None] = _str(16, nullable=True)
    category_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("categories.id")
    )
    subcategory_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("categories.id")
    )
    confidence: Mapped[Decimal | None] = mapped_column(Numeric(4, 3))
    rule_id: Mapped[str | None] = _str(64, nullable=True)
    label_source: Mapped[str | None] = _str(16, nullable=True)
    status: Mapped[str] = _str(16)
    # Words of parsers/sms/codes.py only, never message text (plan M4 D1).
    codes: Mapped[list[str]] = mapped_column(
        ARRAY(String(16)), nullable=False, default=list, server_default="{}"
    )
    recurring_id: Mapped[uuid.UUID | None] = _ref()
    notes_enc: Mapped[bytes | None] = _bytes(nullable=True)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class TransactionSource(Base):
    """Links the raw events that were merged into one transaction."""

    __tablename__ = "transaction_sources"
    __table_args__ = (
        _same_user("transaction_sources", "transaction_id", "transactions", ondelete="CASCADE"),
        _same_user("transaction_sources", "raw_event_id", "raw_events", ondelete="CASCADE"),
        UniqueConstraint(
            "transaction_id", "raw_event_id", name="uq_transaction_sources_transaction_id"
        ),
        Index("ix_transaction_sources_user_id_transaction_id", "user_id", "transaction_id"),
        Index("ix_transaction_sources_user_id_raw_event_id", "user_id", "raw_event_id"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    transaction_id: Mapped[uuid.UUID] = _ref(nullable=False)
    raw_event_id: Mapped[uuid.UUID] = _ref(nullable=False)
    created_at: Mapped[datetime] = _created()


class Loan(Base):
    __tablename__ = "loans"
    __table_args__ = (
        _enum("source", MANUAL_SOURCES),
        _check(f"lender {_NO_LONG_NUMBER}", "lender_digits"),
        _check("principal_paise > 0", "principal"),
        _check("emi_paise > 0", "emi"),
        _check("end_on >= start_on", "dates"),
        _same_user("loans", "account_id", "accounts"),
        Index("ix_loans_user_id_account_id", "user_id", "account_id"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    account_id: Mapped[uuid.UUID | None] = _ref()
    lender: Mapped[str] = _str(64)
    principal_paise: Mapped[int] = _paise()
    emi_paise: Mapped[int] = _paise()
    start_on: Mapped[date | None] = mapped_column(Date)
    end_on: Mapped[date | None] = mapped_column(Date)
    source: Mapped[str] = _str(16)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class Instrument(Base):
    """Public security reference data. No owner: the same fund is the same for everyone."""

    __tablename__ = "instruments"
    __table_args__ = (
        _enum("kind", INSTRUMENT_KINDS),
        UniqueConstraint("isin", name="uq_instruments_isin"),
        Index(
            "uq_instruments_amfi_code",
            "amfi_code",
            unique=True,
            postgresql_where=text("amfi_code IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = _pk()
    isin: Mapped[str | None] = _str(12, nullable=True)
    amfi_code: Mapped[str | None] = _str(16, nullable=True)
    name: Mapped[str] = _str(200)
    kind: Mapped[str] = _str(16)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class Holding(Base):
    __tablename__ = "holdings"
    __table_args__ = (
        _enum("source", HOLDING_SOURCES),
        _check("units >= 0", "units"),
        _check("value_paise >= 0", "value"),
        _check("(folio_enc IS NULL) = (folio_hmac IS NULL)", "folio_pair"),
        Index(
            "uq_holdings_position",
            "user_id",
            "instrument_id",
            "folio_hmac",
            "as_of",
            "source",
            unique=True,
            postgresql_nulls_not_distinct=True,
        ),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    instrument_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("instruments.id"), nullable=False
    )
    folio_enc: Mapped[bytes | None] = _bytes(nullable=True)
    folio_hmac: Mapped[bytes | None] = _bytes(nullable=True)
    units: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    value_paise: Mapped[int] = _paise()
    # Unit price in rupees (a price, not a money amount).
    nav: Mapped[Decimal | None] = mapped_column(Numeric(18, 4))
    as_of: Mapped[date] = mapped_column(Date, nullable=False)
    source: Mapped[str] = _str(16)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class InvestmentTxn(Base):
    __tablename__ = "investment_txns"
    __table_args__ = (
        _enum("kind", INVESTMENT_KINDS),
        _enum("direction", DIRECTIONS),
        _check("units >= 0", "units"),
        _check("amount_paise > 0", "amount"),
        _same_user("investment_txns", "matched_transaction_id", "transactions"),
        Index("ix_investment_txns_user_id_instrument_id", "user_id", "instrument_id", "date"),
        Index(
            "ix_investment_txns_user_id_matched_transaction_id",
            "user_id",
            "matched_transaction_id",
        ),
        # the same line of a statement, imported again
        Index(
            "uq_investment_txns_natural",
            "user_id",
            "instrument_id",
            "folio_hmac",
            "date",
            "kind",
            "direction",
            "units",
            "amount_paise",
            unique=True,
            postgresql_nulls_not_distinct=True,
        ),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    instrument_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("instruments.id"), nullable=False
    )
    txn_date: Mapped[date] = mapped_column("date", Date, nullable=False)
    kind: Mapped[str] = _str(16)
    # Money direction as seen by the investor: debit buys, credit pays out (also switch legs).
    direction: Mapped[str] = _str(8)
    units: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    amount_paise: Mapped[int] = _paise()
    matched_transaction_id: Mapped[uuid.UUID | None] = _ref()
    folio_hmac: Mapped[bytes | None] = _bytes(nullable=True)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class OtherAsset(Base):
    __tablename__ = "other_assets"
    __table_args__ = (
        _enum("kind", ASSET_KINDS),
        _enum("source", MANUAL_SOURCES),
        _check("value_paise >= 0", "value"),
        Index("ix_other_assets_user_id_kind", "user_id", "kind"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    kind: Mapped[str] = _str(16)
    name_enc: Mapped[bytes] = _bytes()
    value_paise: Mapped[int] = _paise()
    maturity_on: Mapped[date | None] = mapped_column(Date)
    premium_due_on: Mapped[date | None] = mapped_column(Date)
    source: Mapped[str] = _str(16)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class Alert(Base):
    __tablename__ = "alerts"
    __table_args__ = (
        _enum("status", ALERT_STATUSES),
        # one alert per subject and due time, so re-running an agent adds nothing
        Index(
            "uq_alerts_subject",
            "user_id",
            "kind",
            "ref_table",
            "ref_id",
            "due_at",
            unique=True,
            postgresql_nulls_not_distinct=True,
        ),
        Index("ix_alerts_user_id_status_due_at", "user_id", "status", "due_at"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    kind: Mapped[str] = _str(32)
    ref_table: Mapped[str | None] = _str(64, nullable=True)
    ref_id: Mapped[uuid.UUID | None] = _ref()
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    # ids, amounts and dates only (D3)
    payload: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    status: Mapped[str] = _str(16)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class PushSubscription(Base):
    __tablename__ = "push_subscriptions"
    __table_args__ = (
        UniqueConstraint(
            "user_id", "endpoint_hmac", name="uq_push_subscriptions_user_id_endpoint_hmac"
        ),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    endpoint_enc: Mapped[bytes] = _bytes()
    endpoint_hmac: Mapped[bytes] = _bytes()
    p256dh_enc: Mapped[bytes] = _bytes()
    auth_enc: Mapped[bytes] = _bytes()
    created_at: Mapped[datetime] = _created()


class ChatMessage(Base):
    __tablename__ = "chat_messages"
    __table_args__ = (
        _enum("role", CHAT_ROLES),
        Index("ix_chat_messages_user_id_session_id", "user_id", "session_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    session_id: Mapped[uuid.UUID] = _ref(nullable=False)
    role: Mapped[str] = _str(16)
    content_enc: Mapped[bytes] = _bytes()
    tool_calls_enc: Mapped[bytes | None] = _bytes(nullable=True)
    created_at: Mapped[datetime] = _created()


class MlModel(Base):
    """The learned classifier of one user, sealed with that user's data key (plan M6 D3)."""

    __tablename__ = "ml_models"
    __table_args__ = (
        _check("version > 0 AND labels > 0 AND accuracy BETWEEN 0 AND 1", "values"),
        UniqueConstraint("user_id", "version", name="uq_ml_models_user_id_version"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    blob_enc: Mapped[bytes] = _bytes()
    labels: Mapped[int] = mapped_column(Integer, nullable=False)
    accuracy: Mapped[Decimal] = mapped_column(Numeric(4, 3), nullable=False)
    created_at: Mapped[datetime] = _created()


class LlmUsage(Base):
    __tablename__ = "llm_usage"
    __table_args__ = (
        _enum("purpose", LLM_PURPOSES),
        _check("input_tokens >= 0 AND output_tokens >= 0 AND cost_micro_usd >= 0", "counts"),
        Index("ix_llm_usage_user_id_created_at", "user_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    purpose: Mapped[str] = _str(16)
    input_tokens: Mapped[int] = mapped_column(Integer, nullable=False)
    output_tokens: Mapped[int] = mapped_column(Integer, nullable=False)
    cost_micro_usd: Mapped[int] = mapped_column(BigInteger, nullable=False)
    created_at: Mapped[datetime] = _created()


class Setting(Base):
    __tablename__ = "settings"
    __table_args__ = (UniqueConstraint("user_id", "key", name="uq_settings_user_id_key"),)

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _owner()
    key: Mapped[str] = _str(64)
    # ids, amounts and dates only (D3)
    value: Mapped[Any] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()
