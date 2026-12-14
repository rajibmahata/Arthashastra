"""Queue monitor: stalled jobs, stale queue, failed jobs without an alert, health count."""

from __future__ import annotations

import uuid

import httpx
import pytest

from arthashastra.agents.app import app

from .conftest import AppUser
from .queueing import Queue, queue

__all__ = ["queue"]
pytestmark = pytest.mark.integration


async def _job() -> int:
    return await app.tasks["ingest"].defer_async(raw_event_id=str(uuid.uuid4()))


def _take(queue: Queue, job_id: int, *, heartbeat_age: str, attempts: int = 0) -> None:
    """Put a job in the hands of a worker whose last heartbeat is that old."""
    worker = queue.one(
        "INSERT INTO procrastinate_workers (last_heartbeat) VALUES (now() - %s::interval) "
        "RETURNING id",
        heartbeat_age,
    )
    queue.sql(
        "UPDATE procrastinate_jobs SET status = 'doing', worker_id = %s, attempts = %s "
        "WHERE id = %s",
        worker,
        attempts,
        job_id,
    )


async def _monitor(queue: Queue) -> None:
    await app.tasks["queue_monitor"].defer_async(timestamp=0)
    await queue.work("periodic")
    assert queue.jobs("queue_monitor")[-1][1] == "succeeded"


def _status(queue: Queue, job_id: int) -> tuple[str, int]:
    ((status, attempts),) = queue.sql(
        "SELECT status::text, attempts FROM procrastinate_jobs WHERE id = %s", job_id
    )
    return status, attempts


def _kinds(queue: Queue) -> list[str]:
    return [r[0] for r in queue.sql("SELECT kind FROM alerts ORDER BY kind")]


def _age(queue: Queue, job_id: int, age: str) -> None:
    queue.sql(
        "UPDATE procrastinate_events SET at = now() - %s::interval WHERE job_id = %s", age, job_id
    )


async def test_stalled_jobs_are_retried(user: AppUser, queue: Queue) -> None:
    stalled, orphan, alive = await _job(), await _job(), await _job()
    _take(queue, stalled, heartbeat_age="5 minutes")
    queue.sql("UPDATE procrastinate_jobs SET status = 'doing' WHERE id = %s", orphan)
    _take(queue, alive, heartbeat_age="0 seconds")
    await _monitor(queue)
    assert _status(queue, stalled) == ("todo", 1)
    assert _status(queue, orphan) == ("todo", 1)
    assert _status(queue, alive) == ("doing", 0)
    assert _kinds(queue) == []
    await queue.work("ingest")
    assert _status(queue, stalled)[0] == "succeeded"


async def test_job_that_stalls_every_time_fails_with_an_alert(user: AppUser, queue: Queue) -> None:
    job_id = await _job()
    _take(queue, job_id, heartbeat_age="5 minutes", attempts=3)
    await _monitor(queue)
    assert _status(queue, job_id) == ("failed", 4)
    assert _kinds(queue) == ["job_failed"]
    await _monitor(queue)
    assert _kinds(queue) == ["job_failed"]


async def test_failed_job_without_alert_gets_one(user: AppUser, queue: Queue) -> None:
    """A job the wrapper never ran (unknown task) still ends in an alert."""
    await app.configure_task("no_such_agent").defer_async()
    await queue.work()
    assert queue.jobs("no_such_agent")[0][1] == "failed"
    assert _kinds(queue) == []
    await _monitor(queue)
    await _monitor(queue)
    assert queue.sql("SELECT kind, ref_table FROM alerts") == [("job_failed", "no_such_agent")]


async def test_stale_queue_raises_one_alert(
    user: AppUser, queue: Queue, client: httpx.AsyncClient
) -> None:
    job_id = await _job()
    _age(queue, job_id, "9 minutes")
    await _monitor(queue)
    assert _kinds(queue) == []

    _age(queue, job_id, "11 minutes")
    body = (await client.get("/api/v1/health")).json()["queue"]
    assert body["stale"] is True and body["oldest_pending_age_s"] >= 660
    assert body["depth"] == 1 and body["failed"] == 0
    await _monitor(queue)
    await _monitor(queue)
    ((kind, ref_table, payload),) = queue.sql("SELECT kind, ref_table, payload FROM alerts")
    assert (kind, ref_table) == ("queue_stale", "queue_monitor")
    assert payload["depth"] == 1 and payload["oldest_pending_age_s"] >= 660


async def test_job_scheduled_for_later_is_not_pending(user: AppUser, queue: Queue) -> None:
    later = app.tasks["ingest"].configure(schedule_in={"hours": 1})
    job_id = await later.defer_async(raw_event_id=str(uuid.uuid4()))
    _age(queue, job_id, "1 day")
    await _monitor(queue)
    assert _kinds(queue) == []


async def test_health_counts_failed_jobs(queue: Queue, client: httpx.AsyncClient) -> None:
    await app.configure_task("no_such_agent").defer_async()
    await queue.work()
    r = await client.get("/api/v1/health")
    assert r.json()["queue"] == {
        "depth": 0,
        "oldest_pending_age_s": 0,
        "stale": False,
        "failed": 1,
    }
