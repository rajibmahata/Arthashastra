"""M3: audit rows older than 2 years may be deleted (plan D6); the SMS body purge index
follows the time of storage, not of arrival (D7).

Revision ID: 0006
Revises: 0005
"""
import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None

# OLD exists only for row triggers, so it is read inside the DELETE branch.
PURGE_ALLOWED = """
CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.created_at < now() - interval '2 years' THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION 'audit_log is append only';
END
$$
"""

APPEND_ONLY = """
        CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          RAISE EXCEPTION 'audit_log is append only';
        END
        $$
        """


def _body_index(old: str, new: str, column: str) -> None:
    op.drop_index(old, table_name="raw_events")
    op.create_index(new, "raw_events", [column], postgresql_where=sa.text("body_enc IS NOT NULL"))


def upgrade() -> None:
    op.execute(PURGE_ALLOWED)
    _body_index(
        "ix_raw_events_received_at_with_body", "ix_raw_events_created_at_with_body", "created_at"
    )


def downgrade() -> None:
    _body_index(
        "ix_raw_events_created_at_with_body", "ix_raw_events_received_at_with_body", "received_at"
    )
    op.execute(APPEND_ONLY)
