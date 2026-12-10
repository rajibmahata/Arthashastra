"""M2 review (ADR 005): tighter raw body rule, shared instruments, natural keys for imports,
system only merchant directory, wider long number check.

Revision ID: 0005
Revises: 0004
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None

OLD_NUMBER = "!~ '[0-9]([ ._/-]?[0-9]){4}'"
NEW_NUMBER = "!~ '[0-9]([ ._,:+/-]?[0-9]){4}'"
NUMBER_CHECKS = (
    ("accounts", "institution", "ck_accounts_institution_digits"),
    ("loans", "lender", "ck_loans_lender_digits"),
)
INSTRUMENT_REFS = ("holdings", "investment_txns")


def _number_checks(rule: str) -> None:
    for table, column, name in NUMBER_CHECKS:
        op.drop_constraint(op.f(name), table, type_="check")
        op.create_check_constraint(op.f(name), table, f"{column} {rule}")


def upgrade() -> None:
    # A raw body lives only while the event still has to be parsed.
    op.execute(
        "UPDATE raw_events SET body_enc = NULL "
        "WHERE body_enc IS NOT NULL AND status NOT IN ('received', 'parse_failed')"
    )
    op.drop_constraint(op.f("ck_raw_events_parsed_keeps_no_body"), "raw_events", type_="check")
    op.create_check_constraint(
        op.f("ck_raw_events_body_only_while_unparsed"),
        "raw_events",
        "body_enc IS NULL OR status IN ('received', 'parse_failed')",
    )

    # Instruments are public reference data: no owner, so nothing to check against.
    for table in INSTRUMENT_REFS:
        op.execute(f"DROP TRIGGER {table}_instrument_id_owner ON {table}")
    op.execute("DROP TRIGGER instruments_owner_fixed ON instruments")
    op.drop_column("instruments", "user_id")  # its index and foreign key go with it
    op.drop_index("ix_instruments_amfi_code", table_name="instruments")
    op.create_index(
        "uq_instruments_amfi_code",
        "instruments",
        ["amfi_code"],
        unique=True,
        postgresql_where=sa.text("amfi_code IS NOT NULL"),
    )

    # Natural keys, so a repeated import adds nothing.
    op.create_index(
        "uq_transactions_reference",
        "transactions",
        ["user_id", "account_id", "direction", "amount_paise", "ref_no_hmac"],
        unique=True,
        postgresql_where=sa.text("ref_no_hmac IS NOT NULL AND account_id IS NOT NULL"),
    )
    op.add_column("investment_txns", sa.Column("folio_hmac", sa.LargeBinary(), nullable=True))
    op.create_index(
        "uq_investment_txns_natural",
        "investment_txns",
        [
            "user_id",
            "instrument_id",
            "folio_hmac",
            "date",
            "kind",
            "direction",
            "units",
            "amount_paise",
        ],
        unique=True,
        postgresql_nulls_not_distinct=True,
    )

    op.create_check_constraint(
        op.f("ck_merchant_directory_system_only"), "merchant_directory", "user_id IS NULL"
    )
    _number_checks(NEW_NUMBER)


def downgrade() -> None:
    _number_checks(OLD_NUMBER)
    op.drop_constraint(
        op.f("ck_merchant_directory_system_only"), "merchant_directory", type_="check"
    )

    op.drop_index("uq_investment_txns_natural", table_name="investment_txns")
    op.drop_column("investment_txns", "folio_hmac")
    op.drop_index("uq_transactions_reference", table_name="transactions")

    op.drop_index("uq_instruments_amfi_code", table_name="instruments")
    op.create_index("ix_instruments_amfi_code", "instruments", ["amfi_code"])
    op.add_column("instruments", sa.Column("user_id", postgresql.UUID(), nullable=True))
    op.create_foreign_key(
        op.f("fk_instruments_user_id_users"),
        "instruments",
        "users",
        ["user_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.create_index("ix_instruments_user_id", "instruments", ["user_id"])
    for table in INSTRUMENT_REFS:
        op.execute(
            f"CREATE TRIGGER {table}_instrument_id_owner BEFORE INSERT OR UPDATE OF user_id, "
            f"instrument_id ON {table} FOR EACH ROW "
            "EXECUTE FUNCTION require_same_owner('instruments', 'instrument_id')"
        )
    op.execute(
        "CREATE TRIGGER instruments_owner_fixed BEFORE UPDATE OF user_id ON instruments "
        "FOR EACH ROW WHEN (OLD.user_id IS DISTINCT FROM NEW.user_id) "
        "EXECUTE FUNCTION owner_is_fixed()"
    )

    op.drop_constraint(
        op.f("ck_raw_events_body_only_while_unparsed"), "raw_events", type_="check"
    )
    op.create_check_constraint(
        op.f("ck_raw_events_parsed_keeps_no_body"),
        "raw_events",
        "status <> 'parsed' OR body_enc IS NULL",
    )
