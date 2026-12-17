"""M13: inbox for results forwarded by the iPhone Shortcut. Ciphertext only (sealed to the user's
inbox public key), plus the public key itself.

Revision ID: 0011
Revises: 0010
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def _created(name: str = "created_at") -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        name, sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
    )


def upgrade() -> None:
    op.create_table(
        "inbox_keys",
        sa.Column(
            "user_id",
            UUID(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("public_key", sa.LargeBinary(), nullable=False),
        _created("updated_at"),
    )
    op.create_table(
        "inbox_items",
        sa.Column("id", UUID(), primary_key=True),
        sa.Column("user_id", UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("dedupe_hash", sa.LargeBinary(), nullable=False),
        sa.Column("ciphertext", sa.LargeBinary(), nullable=False),
        _created(),
        sa.UniqueConstraint("user_id", "dedupe_hash", name="uq_inbox_items_user_id_dedupe_hash"),
    )
    op.create_index("ix_inbox_items_user_id_created_at", "inbox_items", ["user_id", "created_at"])


def downgrade() -> None:
    op.drop_table("inbox_items")
    op.drop_table("inbox_keys")
