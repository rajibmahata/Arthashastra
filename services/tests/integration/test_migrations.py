import psycopg
import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import create_engine

from arthashastra.config import Settings
from arthashastra.db.migrate import (
    alembic_config,
    ensure_procrastinate_schema,
    upgrade_alembic,
)
from arthashastra.db.models import Base

pytestmark = pytest.mark.integration


def _query(conninfo: str, sql: str) -> object:
    with psycopg.connect(conninfo) as c:
        return c.execute(sql).fetchone()[0]  # type: ignore[index]


M1_TABLES = (
    "users",
    "webauthn_credentials",
    "sessions",
    "recovery_codes",
    "devices",
    "audit_log",
)
M2_TABLES = (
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
    "llm_usage",
    "settings",
)


def _count(conninfo: str, names: tuple[str, ...]) -> object:
    with psycopg.connect(conninfo) as c:
        row = c.execute(
            "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' "
            "AND table_name = ANY(%s)",
            (list(names),),
        ).fetchone()
    assert row is not None
    return row[0]


_LOCKOUT_COL = (
    "SELECT count(*) FROM information_schema.columns "
    "WHERE table_name = 'users' AND column_name = 'lockout_count'"
)
_TRIGGERS = "SELECT count(*) FROM pg_trigger WHERE tgname LIKE 'audit_log_no_%'"
_OWNER_FN = "SELECT to_regproc('require_same_owner') IS NULL"


def test_alembic_roundtrip(pg_url: str) -> None:
    s = Settings(database_url=pg_url)
    ext = "SELECT count(*) FROM pg_extension WHERE extname='pgcrypto'"
    upgrade_alembic(s)
    assert _query(s.conninfo, ext) == 1
    assert _count(s.conninfo, M1_TABLES) == len(M1_TABLES)
    assert _count(s.conninfo, M2_TABLES) == len(M2_TABLES)
    assert _query(s.conninfo, _TRIGGERS) == 2
    assert _query(s.conninfo, _LOCKOUT_COL) == 1
    command.downgrade(alembic_config(s), "0004")
    assert _count(s.conninfo, M2_TABLES) == len(M2_TABLES)
    command.downgrade(alembic_config(s), "0003")
    assert _count(s.conninfo, M2_TABLES) == 0
    assert _count(s.conninfo, M1_TABLES) == len(M1_TABLES)
    assert _query(s.conninfo, _OWNER_FN) is True
    command.downgrade(alembic_config(s), "0002")
    assert _query(s.conninfo, _LOCKOUT_COL) == 0
    assert _count(s.conninfo, M1_TABLES) == len(M1_TABLES)
    command.downgrade(alembic_config(s), "0001")
    assert _count(s.conninfo, M1_TABLES) == 0
    assert _query(s.conninfo, "SELECT to_regproc('audit_log_append_only') IS NULL") is True
    assert _query(s.conninfo, ext) == 1
    command.downgrade(alembic_config(s), "base")
    assert _query(s.conninfo, ext) == 0
    upgrade_alembic(s)  # and up again, idempotent
    assert _query(s.conninfo, ext) == 1
    assert _count(s.conninfo, M1_TABLES + M2_TABLES) == len(M1_TABLES + M2_TABLES)
    assert _query(s.conninfo, "SELECT version_num FROM alembic_version") == "0008"
    assert _query(s.conninfo, _LOCKOUT_COL) == 1


_SCHEMA_SQL = {
    "columns": "SELECT table_name, column_name, data_type, is_nullable, column_default, "
    "character_maximum_length, numeric_precision, numeric_scale "
    "FROM information_schema.columns WHERE table_schema = 'public'",
    "constraints": "SELECT conrelid::regclass::text, conname, pg_get_constraintdef(oid) "
    "FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND conrelid <> 0",
    "indexes": "SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'",
}


def _schema(conninfo: str) -> dict[str, set[tuple[object, ...]]]:
    skip = ("procrastinate", "alembic_version")
    with psycopg.connect(conninfo) as c:
        return {
            name: {r for r in c.execute(sql).fetchall() if not str(r[0]).startswith(skip)}
            for name, sql in _SCHEMA_SQL.items()
        }


_TRIGGER_SQL = (
    "SELECT tgrelid::regclass::text, tgname, pg_get_triggerdef(oid) FROM pg_trigger "
    "WHERE NOT tgisinternal AND tgrelid::regclass::text NOT LIKE 'procrastinate%'"
)


def _full_schema(conninfo: str) -> dict[str, set[tuple[object, ...]]]:
    with psycopg.connect(conninfo) as c:
        triggers = set(c.execute(_TRIGGER_SQL).fetchall())
    return _schema(conninfo) | {"triggers": triggers}


def test_downgrade_of_0005_restores_0004(pg_url: str) -> None:
    s = Settings(database_url=pg_url)
    cfg = alembic_config(s)
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "0004")
    before = _full_schema(s.conninfo)
    command.upgrade(cfg, "0005")
    assert _full_schema(s.conninfo) != before
    command.downgrade(cfg, "0004")
    assert _full_schema(s.conninfo) == before
    upgrade_alembic(s)


_AUDIT_FN = "SELECT pg_get_functiondef(oid) FROM pg_proc WHERE proname = 'audit_log_append_only'"


def test_downgrade_of_0006_restores_0005(pg_url: str) -> None:
    s = Settings(database_url=pg_url)
    cfg = alembic_config(s)
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "0005")
    before = _full_schema(s.conninfo), _query(s.conninfo, _AUDIT_FN)
    command.upgrade(cfg, "0006")
    after = _full_schema(s.conninfo), _query(s.conninfo, _AUDIT_FN)
    assert after[0]["indexes"] != before[0]["indexes"] and after[1] != before[1]
    command.downgrade(cfg, "0005")
    assert (_full_schema(s.conninfo), _query(s.conninfo, _AUDIT_FN)) == before
    upgrade_alembic(s)


def test_models_match_the_migrated_schema(pg_url: str) -> None:
    s = Settings(database_url=pg_url)
    upgrade_alembic(s)
    engine = create_engine(s.sqlalchemy_url)
    with engine.connect() as conn:
        context = MigrationContext.configure(
            conn,
            opts={
                "compare_type": True,
                "include_name": lambda name, kind, _: (
                    not (kind == "table" and str(name).startswith("procrastinate"))
                ),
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


async def test_procrastinate_schema(pg_url: str) -> None:
    s = Settings(database_url=pg_url)
    await ensure_procrastinate_schema(s)  # applies once, or no-op on a reused database
    assert _query(s.conninfo, "SELECT to_regclass('procrastinate_jobs') IS NOT NULL") is True
    assert await ensure_procrastinate_schema(s) is False  # a further run is always a no-op
