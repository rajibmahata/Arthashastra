"""M4: the short codes and keywords kept from a parsed message (plan M4 D1).

Revision ID: 0007
Revises: 0006
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import ARRAY

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "transactions",
        sa.Column("codes", ARRAY(sa.String(16)), nullable=False, server_default="{}"),
    )


def downgrade() -> None:
    op.drop_column("transactions", "codes")
