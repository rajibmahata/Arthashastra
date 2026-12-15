"""M5: a statement upload knows its account and the days it covers, for reconciliation.

Revision ID: 0008
Revises: 0007
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None

_FK = "fk_uploads_account_id_accounts"


def upgrade() -> None:
    op.add_column("uploads", sa.Column("account_id", UUID(as_uuid=True)))
    op.add_column("uploads", sa.Column("period_from", sa.Date))
    op.add_column("uploads", sa.Column("period_to", sa.Date))
    op.create_foreign_key(_FK, "uploads", "accounts", ["user_id", "account_id"], ["user_id", "id"])


def downgrade() -> None:
    op.drop_constraint(_FK, "uploads", type_="foreignkey")
    for column in ("period_to", "period_from", "account_id"):
        op.drop_column("uploads", column)
