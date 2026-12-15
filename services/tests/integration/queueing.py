"""A real Procrastinate queue on the test database, run by a real worker."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

import procrastinate
import psycopg
import pytest

from arthashastra.agents import runtime
from arthashastra.agents.app import app
from arthashastra.config import Settings
from arthashastra.db.migrate import ensure_procrastinate_schema

_CLEAN = (
    "TRUNCATE procrastinate_jobs, procrastinate_events, procrastinate_periodic_defers CASCADE",
    "DELETE FROM procrastinate_workers",
    "DELETE FROM alerts",
)


class Queue:
    def __init__(self, conninfo: str) -> None:
        self.conninfo = conninfo

    def sql(self, query: str, *params: Any) -> list[tuple[Any, ...]]:
        with psycopg.connect(self.conninfo, autocommit=True) as conn:
            cur = conn.execute(query, params or None)  # type: ignore[arg-type]
            return cur.fetchall() if cur.description else []

    def one(self, query: str, *params: Any) -> Any:
        return self.sql(query, *params)[0][0]

    def jobs(self, task: str) -> list[tuple[Any, ...]]:
        """(id, status, attempts, args, queueing_lock) oldest first."""
        return self.sql(
            "SELECT id, status::text, attempts, args, queueing_lock FROM procrastinate_jobs "
            "WHERE task_name = %s ORDER BY id",
            task,
        )

    async def work(self, *queues: str) -> None:
        """Run a worker until nothing is due, jobs queued by other jobs included."""
        wanted = list(queues) or None
        for _ in range(10):  # a job chain is at most a few agents long
            await app.run_worker_async(
                wait=False,
                concurrency=4,
                queues=wanted,
                install_signal_handlers=False,
                listen_notify=False,
            )
            due = self.one(
                "SELECT count(*) FROM procrastinate_jobs WHERE status = 'todo' "
                "AND (scheduled_at IS NULL OR scheduled_at <= now()) "
                "AND (%s::text[] IS NULL OR queue_name = ANY(%s))",
                wanted,
                wanted,
            )
            if not due:
                return

    def make_due(self) -> None:
        self.sql("UPDATE procrastinate_jobs SET scheduled_at = now() WHERE status = 'todo'")


@pytest.fixture
async def queue(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[Queue]:
    await ensure_procrastinate_schema(settings)
    q = Queue(settings.conninfo)
    for statement in _CLEAN:
        q.sql(statement)
    app.perform_import_paths()
    # No periodic deferring inside tests: jobs appear only when a test creates them.
    monkeypatch.setattr(app.periodic_registry, "periodic_tasks", {})
    engine = runtime.bind(settings)
    with app.replace_connector(procrastinate.PsycopgConnector(conninfo=settings.conninfo)):
        async with app.open_async():
            yield q
    runtime.unbind()
    await engine.dispose()
    for statement in _CLEAN:
        q.sql(statement)
