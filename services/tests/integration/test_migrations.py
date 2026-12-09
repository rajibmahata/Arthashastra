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


def test_alembic_roundtrip(pg_url: str) -> None:
    s = Settings(database_url=pg_url)
    ext = "SELECT count(*) FROM pg_extension WHERE extname='pgcrypto'"
    upgrade_alembic(s)
    assert _query(s.conninfo, ext) == 1
    command.downgrade(alembic_config(s), "base")
    assert _query(s.conninfo, ext) == 0
    upgrade_alembic(s)  # and up again, idempotent
    assert _query(s.conninfo, ext) == 1


async def test_procrastinate_schema(pg_url: str) -> None:
    s = Settings(database_url=pg_url)
    await ensure_procrastinate_schema(s)  # applies once, or no-op on a reused database
    assert _query(s.conninfo, "SELECT to_regclass('procrastinate_jobs') IS NOT NULL") is True
    assert await ensure_procrastinate_schema(s) is False  # a further run is always a no-op
