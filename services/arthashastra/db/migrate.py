"""One-shot migration: Alembic head, system seed data, then the Procrastinate queue schema
if absent."""

from __future__ import annotations

import asyncio
from pathlib import Path

import procrastinate
import psycopg
import structlog
from alembic import command
from alembic.config import Config

from arthashastra.config import Settings, get_settings
from arthashastra.db.seed import apply_seeds
from arthashastra.logging import configure_logging

log = structlog.get_logger()
_ALEMBIC_DIR = Path(__file__).parent / "migrations"


def alembic_config(settings: Settings) -> Config:
    cfg = Config()
    cfg.set_main_option("script_location", str(_ALEMBIC_DIR))
    cfg.set_main_option("sqlalchemy.url", settings.sqlalchemy_url.replace("%", "%%"))
    return cfg


def upgrade_alembic(settings: Settings) -> None:
    command.upgrade(alembic_config(settings), "head")


async def ensure_procrastinate_schema(settings: Settings) -> bool:
    """Apply the queue schema once. Returns True if it was applied now."""
    from arthashastra.agents.app import app

    async with await psycopg.AsyncConnection.connect(settings.conninfo) as conn:
        cur = await conn.execute("SELECT to_regclass('procrastinate_jobs')")
        row = await cur.fetchone()
    if row and row[0] is not None:
        return False
    bound = app.with_connector(procrastinate.PsycopgConnector(conninfo=settings.conninfo))
    async with bound.open_async():
        await bound.schema_manager.apply_schema_async()
    return True


def main() -> None:
    configure_logging()
    settings = get_settings()
    upgrade_alembic(settings)
    seeds = apply_seeds(settings)
    applied = asyncio.run(ensure_procrastinate_schema(settings))
    log.info(
        "migrate_done",
        procrastinate_schema_applied=applied,
        seed_rows_changed=seeds.changed,
        seed_categories=seeds.categories,
        seed_merchants=seeds.merchants,
        seed_rules=seeds.rules,
    )


if __name__ == "__main__":
    main()
