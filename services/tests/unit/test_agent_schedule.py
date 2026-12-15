"""Periodic schedules fire at the stated IST times; retries wait 10, 60 and 300 seconds."""

from __future__ import annotations

from datetime import UTC, datetime
from zoneinfo import ZoneInfo

from procrastinate import jobs, periodic

from arthashastra.agents.app import app
from arthashastra.agents.runtime import AgentRetry

IST = ZoneInfo("Asia/Kolkata")


def _periodic(name: str) -> periodic.PeriodicTask:  # type: ignore[type-arg]
    app.perform_import_paths()
    found = [t for t in app.periodic_registry.periodic_tasks.values() if t.task.name == name]
    assert len(found) == 1, name
    return found[0]


def _fired(name: str, at: datetime, since: datetime | None = None) -> list[datetime]:
    deferrer = periodic.PeriodicDeferrer(registry=app.periodic_registry)
    stamps = deferrer.get_timestamps(
        _periodic(name), int(since.timestamp()) if since else None, at.timestamp()
    )
    return [datetime.fromtimestamp(t, IST) for t in stamps]


def test_housekeeping_runs_every_hour() -> None:
    """Hourly, so that a body purged at 29 days is never kept 30."""
    since = datetime(2026, 12, 11, 0, 0, tzinfo=IST)
    assert _fired("housekeeping", datetime(2026, 12, 11, 3, 0, 5, tzinfo=IST), since) == [
        datetime(2026, 12, 11, h, 0, tzinfo=IST) for h in (1, 2, 3)
    ]


def test_queue_monitor_runs_every_five_minutes() -> None:
    since = datetime(2026, 12, 11, 10, 0, tzinfo=IST)
    assert _fired("queue_monitor", datetime(2026, 12, 11, 10, 15, 1, tzinfo=IST), since) == [
        datetime(2026, 12, 11, 10, m, tzinfo=IST) for m in (5, 10, 15)
    ]


def test_schedules_are_declared_in_ist() -> None:
    for name in ("housekeeping", "queue_monitor"):
        assert _periodic(name).tzinfo == IST


def test_worker_knows_every_agent() -> None:
    app.perform_import_paths()
    assert {"ingest", "housekeeping", "queue_monitor"} <= set(app.tasks)


def test_retry_delays() -> None:
    def delay(attempts: int) -> float | None:
        job = jobs.Job(
            id=1, queue="q", lock=None, queueing_lock=None, task_name="t", attempts=attempts
        )
        decision = AgentRetry().get_retry_decision(exception=RuntimeError(), job=job)
        if decision is None:
            return None
        assert decision.retry_at is not None
        return round((decision.retry_at - datetime.now(UTC)).total_seconds())

    assert [delay(n) for n in range(4)] == [10, 60, 300, None]
