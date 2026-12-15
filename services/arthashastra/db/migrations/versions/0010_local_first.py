"""M2 (local-first): drop every table that held financial data, add wrapped keys, ciphertext
sync records, recovery requests and email codes (docs/03 part B, docs/12).

Revision ID: 0010
Revises: 0009
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None

# Dependency order does not matter: CASCADE.
_FINANCIAL = (
    "transaction_sources", "transactions", "raw_events", "uploads", "counterparties",
    "recurring_series", "loans", "holdings", "investment_txns", "instruments", "other_assets",
    "alerts", "push_subscriptions", "chat_messages", "ml_models", "llm_usage", "settings",
    "payment_ids", "accounts", "rules", "merchant_directory", "categories",
)  # fmt: skip


def _created() -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
    )


def _user() -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        "user_id", UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )


def upgrade() -> None:
    for table in _FINANCIAL:
        op.execute(f"DROP TABLE IF EXISTS {table} CASCADE")
    op.execute("DROP FUNCTION IF EXISTS require_same_owner() CASCADE")
    op.execute("DROP FUNCTION IF EXISTS owner_is_fixed() CASCADE")

    op.add_column("users", sa.Column("kdf_salt", sa.LargeBinary()))
    op.add_column("users", sa.Column("kdf_params", JSONB()))
    op.add_column(
        "users",
        sa.Column("recovery_mode", sa.String(8), nullable=False, server_default="admin"),
    )
    op.add_column("users", sa.Column("role", sa.String(8), nullable=False, server_default="user"))
    op.add_column(
        "users", sa.Column("status", sa.String(16), nullable=False, server_default="active")
    )
    op.add_column(
        "users",
        sa.Column("must_change_password", sa.Boolean(), nullable=False, server_default="false"),
    )
    op.create_check_constraint("recovery_mode", "users", "recovery_mode IN ('admin', 'code')")
    op.create_check_constraint("role", "users", "role IN ('user', 'admin')")
    op.create_check_constraint("status", "users", "status IN ('active', 'disabled')")
    op.add_column(
        "devices", sa.Column("platform", sa.String(16), nullable=False, server_default="android")
    )

    op.create_table(
        "wrapped_keys",
        sa.Column("id", UUID(), primary_key=True),
        _user(),
        sa.Column("kind", sa.String(80), nullable=False),
        sa.Column("blob", sa.LargeBinary(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        _created(),
        sa.UniqueConstraint("user_id", "kind", name="uq_wrapped_keys_user_id_kind"),
    )
    op.create_index("ix_wrapped_keys_user_id", "wrapped_keys", ["user_id"])
    op.create_table(
        "sync_records",
        sa.Column("seq", sa.BigInteger(), primary_key=True, autoincrement=True),
        _user(),
        sa.Column("device_id", UUID()),
        sa.Column("ciphertext", sa.LargeBinary(), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        _created(),
    )
    op.create_index("ix_sync_records_user_id_seq", "sync_records", ["user_id", "seq"])
    op.create_table(
        "sync_pushes",
        sa.Column("id", UUID(), primary_key=True),
        _user(),
        sa.Column("idempotency_key", sa.String(64), nullable=False),
        sa.Column("first_seq", sa.BigInteger(), nullable=False),
        sa.Column("last_seq", sa.BigInteger(), nullable=False),
        _created(),
        sa.UniqueConstraint("user_id", "idempotency_key", name="uq_sync_pushes_user_id_key"),
    )
    op.create_index("ix_sync_pushes_user_id", "sync_pushes", ["user_id"])
    op.create_table(
        "sync_snapshots",
        sa.Column("id", UUID(), primary_key=True),
        _user(),
        sa.Column("upto_seq", sa.BigInteger(), nullable=False),
        sa.Column("ciphertext", sa.LargeBinary(), nullable=False),
        _created(),
        sa.UniqueConstraint("user_id", "upto_seq", name="uq_sync_snapshots_user_id_upto_seq"),
    )
    op.create_index("ix_sync_snapshots_user_id", "sync_snapshots", ["user_id"])
    op.create_table(
        "recovery_requests",
        sa.Column("id", UUID(), primary_key=True),
        _user(),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("email_verified_at", sa.DateTime(timezone=True)),
        sa.Column("approved_by", UUID()),
        sa.Column("done_at", sa.DateTime(timezone=True)),
        _created(),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "status IN ('pending', 'approved', 'done', 'rejected', 'expired')",
            name=op.f("ck_recovery_requests_status"),
        ),
    )
    op.create_index("ix_recovery_requests_user_id", "recovery_requests", ["user_id"])
    op.create_table(
        "email_codes",
        sa.Column("id", UUID(), primary_key=True),
        _user(),
        sa.Column("purpose", sa.String(16), nullable=False),
        sa.Column("code_hash", sa.LargeBinary(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        _created(),
    )
    op.create_index("ix_email_codes_user_id", "email_codes", ["user_id"])
    op.create_table(
        "llm_usage",
        sa.Column("id", UUID(), primary_key=True),
        _user(),
        sa.Column("input_tokens", sa.Integer(), nullable=False),
        sa.Column("output_tokens", sa.Integer(), nullable=False),
        sa.Column("cost_micro_usd", sa.BigInteger(), nullable=False),
        _created(),
        sa.CheckConstraint(
            "input_tokens >= 0 AND output_tokens >= 0 AND cost_micro_usd >= 0",
            name=op.f("ck_llm_usage_counts"),
        ),
    )
    op.create_index("ix_llm_usage_user_id", "llm_usage", ["user_id"])
    op.create_index("ix_llm_usage_user_id_created_at", "llm_usage", ["user_id", "created_at"])


def downgrade() -> None:
    raise NotImplementedError("The financial tables are gone for good (ADR 007)")
