"""A job that keeps failing is retried at 10, 60 and 300 seconds, then raises one alert."""

from __future__ import annotations

import logging
import uuid

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from arthashastra.agents import housekeeping, ingest, runtime
from arthashastra.agents.app import app

from .conftest import AppUser, Clock, UserFactory
from .ingesting import URL, batch, message, register
from .queueing import Queue, queue

__all__ = ["queue"]
pytestmark = pytest.mark.integration


def alerts(queue: Queue) -> list[tuple[object, ...]]:
    return queue.sql(
        "SELECT user_id, kind, ref_table, ref_id, payload, status FROM alerts ORDER BY created_at"
    )


async def _fail_to_the_end(queue: Queue, task: str) -> None:
    for number, delay in enumerate((10, 60, 300), start=1):
        await queue.work()
        ((_, status, attempts, *_),) = queue.jobs(task)
        assert (status, attempts) == ("todo", number)
        wait = queue.one(
            "SELECT extract(epoch FROM scheduled_at - now())::float FROM procrastinate_jobs "
            "WHERE task_name = %s",
            task,
        )
        assert delay - 8 < wait <= delay, wait
        assert alerts(queue) == []
        queue.make_due()
    await queue.work()
    ((_, status, attempts, *_),) = queue.jobs(task)
    assert (status, attempts) == ("failed", 4)


async def test_job_failed_alert(
    client: httpx.AsyncClient,
    user: AppUser,
    clock: Clock,
    queue: Queue,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    caplog: pytest.LogCaptureFixture,
) -> None:
    async def broken(*_: object) -> None:
        raise ValueError("SECRETDETAIL from the SMS")

    monkeypatch.setattr(ingest, "hand_over", broken)
    caplog.set_level(logging.DEBUG)
    phone = await register(client, user, clock)
    await client.post(URL, json=batch(phone.id, [message(0)]), headers=phone.auth)
    event_id = queue.one("SELECT id FROM raw_events WHERE user_id = %s", user.id)

    await _fail_to_the_end(queue, "ingest")
    job_id = queue.jobs("ingest")[0][0]
    expected = (
        user.id,
        "job_failed",
        "ingest",
        event_id,
        {"agent": "ingest", "job_id": job_id, "entity_id": str(event_id)},
        "pending",
    )
    assert alerts(queue) == [expected]

    # running the same job again adds nothing, also when the monitor sweeps failed jobs
    await app.job_manager.retry_job_by_id_async(job_id, retry_at=queue.one("SELECT now()"))
    await queue.work("ingest")
    assert queue.jobs("ingest")[0][1] == "failed"
    await app.tasks["queue_monitor"].defer_async(timestamp=0)
    await queue.work()
    assert alerts(queue) == [expected]

    out = capsys.readouterr()
    seen = out.out + out.err + caplog.text
    assert "SECRETDETAIL" not in seen
    assert '"error_type": "ValueError"' in out.out and str(event_id) in out.out
    assert '"duration_ms"' in out.out and f'"job_id": {job_id}' in out.out


async def test_system_job_failure_alerts_the_first_user(
    make_user: UserFactory, queue: Queue, monkeypatch: pytest.MonkeyPatch
) -> None:
    """D5: scheduled work has no user, so the first created user (the owner) is told."""
    first = await make_user()
    await make_user()
    queue.sql("UPDATE users SET created_at = '2000-01-01' WHERE id = %s", first.id)

    async def broken(*_: object) -> None:
        raise RuntimeError("no")

    monkeypatch.setattr(housekeeping, "purge", broken)
    await app.tasks["housekeeping"].defer_async(timestamp=0)
    await _fail_to_the_end(queue, "housekeeping")
    job_id = queue.jobs("housekeeping")[0][0]
    assert alerts(queue) == [
        (
            first.id,
            "job_failed",
            "housekeeping",
            None,
            {"agent": "housekeeping", "job_id": job_id},
            "pending",
        )
    ]
    queue.sql("UPDATE users SET created_at = now() WHERE id = %s", first.id)


async def test_alert_for_a_deleted_entity_goes_to_the_first_user(
    make_user: UserFactory, queue: Queue, monkeypatch: pytest.MonkeyPatch
) -> None:
    await make_user()

    async def broken(*_: object) -> None:
        raise RuntimeError("no")

    monkeypatch.setattr(ingest, "hand_over", broken)
    gone = uuid.uuid4()
    await app.tasks["ingest"].defer_async(raw_event_id=str(gone))
    await _fail_to_the_end(queue, "ingest")
    ((user_id, kind, _, ref_id, *_),) = alerts(queue)
    oldest = queue.one("SELECT id FROM users ORDER BY created_at, id LIMIT 1")
    assert (user_id, kind, ref_id) == (oldest, "job_failed", gone)


async def test_hung_job_times_out_retries_and_alerts(
    make_user: UserFactory,
    queue: Queue,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    assert runtime.TASK_TIMEOUT_S == 600
    await make_user()
    monkeypatch.setattr(runtime, "TASK_TIMEOUT_S", 0.3)

    async def hang(db: AsyncSession, *_: object) -> None:
        await db.execute(text("SELECT pg_sleep(30)"))

    monkeypatch.setattr(ingest, "hand_over", hang)
    await app.tasks["ingest"].defer_async(raw_event_id=str(uuid.uuid4()))
    await _fail_to_the_end(queue, "ingest")
    assert [(a[1], a[2]) for a in alerts(queue)] == [("job_failed", "ingest")]
    assert '"error_type": "TimeoutError"' in capsys.readouterr().out
