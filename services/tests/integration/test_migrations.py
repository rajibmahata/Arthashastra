import psycopg
import pytest
from alembic import command

from arthashastra.config import Settings
from arthashastra.db.migrate import (
    alembic_config,
    ensure_procrastinate_schema,
    upgrade_alembic,
)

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
_TABLES = (
    "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' "
    "AND table_name = ANY(ARRAY['users', 'webauthn_credentials', 'sessions', 'recovery_codes', "
    "'devices', 'audit_log'])"
)
_LOCKOUT_COL = (
    "SELECT count(*) FROM information_schema.columns "
    "WHERE table_name = 'users' AND column_name = 'lockout_count'"
)
_TRIGGERS = "SELECT count(*) FROM pg_trigger WHERE tgname LIKE 'audit_log_no_%'"


def test_alembic_roundtrip(pg_url: str) -> None:
    s = Settings(database_url=pg_url)
    ext = "SELECT count(*) FROM pg_extension WHERE extname='pgcrypto'"
    upgrade_alembic(s)
    assert _query(s.conninfo, ext) == 1
    assert _query(s.conninfo, _TABLES) == len(M1_TABLES)
    assert _query(s.conninfo, _TRIGGERS) == 2
    assert _query(s.conninfo, _LOCKOUT_COL) == 1
    command.downgrade(alembic_config(s), "0002")
    assert _query(s.conninfo, _LOCKOUT_COL) == 0
    assert _query(s.conninfo, _TABLES) == len(M1_TABLES)
    command.downgrade(alembic_config(s), "0001")
    assert _query(s.conninfo, _TABLES) == 0
    assert _query(s.conninfo, "SELECT to_regproc('audit_log_append_only') IS NULL") is True
    assert _query(s.conninfo, ext) == 1
    command.downgrade(alembic_config(s), "base")
    assert _query(s.conninfo, ext) == 0
    upgrade_alembic(s)  # and up again, idempotent
    assert _query(s.conninfo, ext) == 1
    assert _query(s.conninfo, _TABLES) == len(M1_TABLES)
    assert _query(s.conninfo, "SELECT version_num FROM alembic_version") == "0003"
    assert _query(s.conninfo, _LOCKOUT_COL) == 1


async def test_procrastinate_schema(pg_url: str) -> None:
    s = Settings(database_url=pg_url)
    await ensure_procrastinate_schema(s)  # applies once, or no-op on a reused database
    assert _query(s.conninfo, "SELECT to_regclass('procrastinate_jobs') IS NOT NULL") is True
    assert await ensure_procrastinate_schema(s) is False  # a further run is always a no-op
