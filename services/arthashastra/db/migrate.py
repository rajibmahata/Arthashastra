"""One-shot migration: Alembic head. Reference data (categories, directory) is not stored in the
server database any more; it ships as files and as a versioned snapshot (docs/06)."""

from __future__ import annotations

from pathlib import Path

import structlog
from alembic import command
from alembic.config import Config

from arthashastra.config import Settings, get_settings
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


def main() -> None:
    configure_logging()
    upgrade_alembic(get_settings())
    log.info("migrate_done")


if __name__ == "__main__":
    main()
