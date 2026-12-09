"""Shared fixtures. Integration tests use a real PostgreSQL (testcontainers, no DB mocks)."""

from __future__ import annotations

import asyncio
import os
import sys
from collections.abc import Iterator

import pytest


@pytest.fixture(scope="session")
def pg_url() -> Iterator[str]:
    """SQLAlchemy URL of a PostgreSQL 16 database.

    CI sets TEST_DATABASE_URL to a service container; locally testcontainers starts one.
    """
    external = os.environ.get("TEST_DATABASE_URL")
    if external:
        yield external
        return
    from testcontainers.postgres import PostgresContainer

    with PostgresContainer("postgres:16", driver="psycopg") as pg:
        yield pg.get_connection_url()


if sys.platform == "win32":  # psycopg async needs the selector loop; production runs on Linux
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
