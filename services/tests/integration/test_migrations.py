import psycopg
import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import create_engine

from arthashastra.config import Settings
from arthashastra.db.migrate import alembic_config, upgrade_alembic
from arthashastra.db.models import Base

pytestmark = pytest.mark.integration

KEPT = (
    "users",
    "webauthn_credentials",
    "sessions",
    "recovery_codes",
    "devices",
    "audit_log",
    "llm_usage",
)
NEW = (
    "wrapped_keys",
    "sync_records",
    "sync_pushes",
    "sync_snapshots",
    "recovery_requests",
    "email_codes",
    "inbox_keys",
    "inbox_items",
)
GONE = (
    "accounts",
    "payment_ids",
    "raw_events",
    "uploads",
    "counterparties",
    "transactions",
    "transaction_sources",
    "categories",
    "rules",
    "merchant_directory",
    "recurring_series",
    "loans",
    "instruments",
    "holdings",
    "investment_txns",
    "other_assets",
    "alerts",
    "push_subscriptions",
    "chat_messages",
    "ml_models",
    "settings",
)


def _query(conninfo: str, sql: str) -> object:
    with psycopg.connect(conninfo) as c:
        return c.execute(sql).fetchone()[0]  # type: ignore[index]


def _count(conninfo: str, names: tuple[str, ...]) -> int:
    with psycopg.connect(conninfo) as c:
        row = c.execute(
            "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' "
            "AND table_name = ANY(%s)",
            (list(names),),
        ).fetchone()
    assert row is not None
    return int(row[0])


def test_head_is_local_first(pg_url: str) -> None:
    s = Settings(database_url=pg_url)
    upgrade_alembic(s)
    upgrade_alembic(s)  # running it again is a no-op
    assert _query(s.conninfo, "SELECT version_num FROM alembic_version") == "0011"
    assert _count(s.conninfo, KEPT + NEW) == len(KEPT + NEW)
    assert _count(s.conninfo, GONE) == 0
    assert (
        _query(s.conninfo, "SELECT count(*) FROM pg_trigger WHERE tgname LIKE 'audit_log_no_%'")
        == 2
    )


def test_upgrade_from_0009_with_old_rows(pg_url: str) -> None:
    """A database of the old design is converted: financial tables are dropped, accounts stay."""
    s = Settings(database_url=pg_url)
    cfg = alembic_config(s)
    with psycopg.connect(s.conninfo, autocommit=True) as c:
        c.execute("DROP SCHEMA public CASCADE")
        c.execute("CREATE SCHEMA public")
    command.upgrade(cfg, "0009")
    assert _count(s.conninfo, GONE) == len(GONE)
    command.upgrade(cfg, "head")
    assert _count(s.conninfo, GONE) == 0
    assert _count(s.conninfo, NEW) == len(NEW)


_SCHEMA_SQL = {
    "columns": "SELECT table_name, column_name, data_type, is_nullable, column_default, "
    "character_maximum_length, numeric_precision, numeric_scale "
    "FROM information_schema.columns WHERE table_schema = 'public'",
    "constraints": "SELECT conrelid::regclass::text, conname, pg_get_constraintdef(oid) "
    "FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND conrelid <> 0",
    "indexes": "SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'",
}


def _schema(conninfo: str) -> dict[str, set[tuple[object, ...]]]:
    skip = ("alembic_version",)
    with psycopg.connect(conninfo) as c:
        return {
            name: {r for r in c.execute(sql).fetchall() if not str(r[0]).startswith(skip)}
            for name, sql in _SCHEMA_SQL.items()
        }


def test_models_match_the_migrated_schema(pg_url: str) -> None:
    s = Settings(database_url=pg_url)
    upgrade_alembic(s)
    engine = create_engine(s.sqlalchemy_url)
    with engine.connect() as conn:
        context = MigrationContext.configure(
            conn,
            opts={
                "compare_type": True,
            },
        )
        assert compare_metadata(context, Base.metadata) == []

    # Autogenerate ignores check constraints, partial indexes and defaults, so also build
    # the models in an empty database and compare what PostgreSQL holds.
    admin = create_engine(s.sqlalchemy_url, isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.exec_driver_sql("DROP DATABASE IF EXISTS models_scratch")
        conn.exec_driver_sql("CREATE DATABASE models_scratch")
    try:
        scratch = engine.url.set(database="models_scratch")
        built = create_engine(scratch)
        Base.metadata.create_all(built)
        built.dispose()
        url = scratch.render_as_string(hide_password=False)
        from_models = _schema(Settings(database_url=url).conninfo)
        from_migrations = _schema(s.conninfo)
        for name in _SCHEMA_SQL:
            assert from_migrations[name] ^ from_models[name] == set(), name
    finally:
        with admin.connect() as conn:
            conn.exec_driver_sql("DROP DATABASE models_scratch WITH (FORCE)")
        admin.dispose()
        engine.dispose()
