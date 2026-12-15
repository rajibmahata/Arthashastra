"""Hourly housekeeping removes only what is past its limit (plan M3 D6, D7)."""

from __future__ import annotations

import uuid

import psycopg
import pytest

from arthashastra.agents.app import app

from .conftest import AppUser
from .queueing import Queue, queue

__all__ = ["queue"]
pytestmark = pytest.mark.integration


def _event(queue: Queue, user_id: uuid.UUID, *, stored: str, arrived: str) -> uuid.UUID:
    event_id = uuid.uuid4()
    queue.sql(
        "INSERT INTO raw_events (id, user_id, source, body_enc, body_hmac, received_at, status, "
        "created_at) VALUES (%s, %s, 'sms', 'x', %s, now() - %s::interval, 'parse_failed', "
        "now() - %s::interval)",
        event_id,
        user_id,
        event_id.bytes,
        arrived,
        stored,
    )
    return event_id


def _session(queue: Queue, user_id: uuid.UUID, *, expires: str, revoked: str | None) -> uuid.UUID:
    session_id = uuid.uuid4()
    queue.sql(
        "INSERT INTO sessions (id, user_id, refresh_hash, auth_method, expires_at, revoked_at) "
        "VALUES (%s, %s, %s, 'passkey', now() + %s::interval, now() + %s::interval)",
        session_id,
        user_id,
        session_id.bytes,
        expires,
        revoked,
    )
    return session_id


def _audit(queue: Queue, age: str) -> uuid.UUID:
    audit_id = uuid.uuid4()
    queue.sql(
        "INSERT INTO audit_log (id, actor, action, created_at) "
        "VALUES (%s, 'system', 'test.row', now() - %s::interval)",
        audit_id,
        age,
    )
    return audit_id


async def _job(queue: Queue, age: str, *, status: str = "succeeded") -> int:
    job_id = await app.tasks["ingest"].defer_async(raw_event_id=str(uuid.uuid4()))
    if status != "todo":
        queue.sql("UPDATE procrastinate_jobs SET status = 'doing' WHERE id = %s", job_id)
        queue.sql("UPDATE procrastinate_jobs SET status = %s WHERE id = %s", status, job_id)
    queue.sql(
        "UPDATE procrastinate_events SET at = now() - %s::interval WHERE job_id = %s", age, job_id
    )
    return job_id


async def _run(queue: Queue) -> None:
    await app.tasks["housekeeping"].defer_async(timestamp=0)
    await queue.work("periodic")
    assert queue.jobs("housekeeping")[-1][1] == "succeeded"


async def test_only_data_past_each_limit_is_removed(user: AppUser, queue: Queue) -> None:
    old_body = _event(queue, user.id, stored="29 days 1 hour", arrived="29 days 1 hour")
    new_body = _event(queue, user.id, stored="28 days 23 hours", arrived="28 days 23 hours")
    # D7: an old SMS imported today keeps its body, the limit counts from when it was stored
    imported = _event(queue, user.id, stored="1 day", arrived="400 days")

    gone_sessions = [
        _session(queue, user.id, expires="-31 days", revoked=None),
        _session(queue, user.id, expires="5 days", revoked="-31 days"),
    ]
    kept_sessions = [
        _session(queue, user.id, expires="5 days", revoked=None),
        _session(queue, user.id, expires="-29 days", revoked=None),
        _session(queue, user.id, expires="5 days", revoked="-29 days"),
    ]
    old_audit = _audit(queue, "2 years 1 day")
    new_audit = _audit(queue, "1 year 360 days")

    old_jobs = [await _job(queue, "8 days"), await _job(queue, "8 days", status="failed")]
    kept_jobs = [await _job(queue, "6 days"), await _job(queue, "8 days", status="todo")]

    def snapshot() -> tuple[object, ...]:
        return (
            dict(
                queue.sql("SELECT id, body_enc IS NULL FROM raw_events WHERE user_id = %s", user.id)
            ),
            {r[0] for r in queue.sql("SELECT id FROM sessions WHERE user_id = %s", user.id)},
            {r[0] for r in queue.sql("SELECT id FROM audit_log WHERE action = 'test.row'")},
            {j[0] for j in queue.jobs("ingest")},
        )

    await _run(queue)
    bodies, sessions, audit, jobs = snapshot()
    assert bodies == {old_body: True, new_body: False, imported: False}
    assert sessions == set(kept_sessions) and not set(gone_sessions) & set(kept_sessions)
    assert isinstance(audit, set) and new_audit in audit and old_audit not in audit
    assert jobs == set(kept_jobs) and not set(old_jobs) & set(kept_jobs)

    after = snapshot()
    await _run(queue)  # running twice is harmless
    assert snapshot() == after


@pytest.mark.parametrize(
    ("statement", "age"),
    [
        ("DELETE FROM audit_log WHERE id = %s", "1 year 360 days"),
        ("UPDATE audit_log SET action = 'changed' WHERE id = %s", "1 day"),
        ("UPDATE audit_log SET action = 'changed' WHERE id = %s", "3 years"),
        ("UPDATE audit_log SET created_at = '2000-01-01' WHERE id = %s", "1 day"),
    ],
)
def test_audit_log_stays_append_only(queue: Queue, statement: str, age: str) -> None:
    """D6: only rows older than 2 years may be deleted, and nothing else may change."""
    audit_id = _audit(queue, age)
    with pytest.raises(psycopg.errors.RaiseException, match="append only"):
        queue.sql(statement, audit_id)


def test_audit_log_cannot_be_truncated(queue: Queue) -> None:
    with pytest.raises(psycopg.errors.RaiseException, match="append only"):
        queue.sql("TRUNCATE audit_log")


async def test_old_periodic_jobs_can_be_removed(queue: Queue) -> None:
    """Procrastinate keeps a reference from its periodic table to the job it created."""
    task = app.tasks["queue_monitor"]
    deferrer = task.configure(task_kwargs={"timestamp": 600})
    job_id = await app.job_manager.defer_periodic_job(
        job=deferrer.job, periodic_id="", defer_timestamp=600
    )
    await queue.work("periodic")
    linked = "SELECT count(*) FROM procrastinate_periodic_defers WHERE job_id = %s"
    assert queue.one(linked, job_id) == 1
    queue.sql(
        "UPDATE procrastinate_events SET at = now() - interval '8 days' WHERE job_id = %s", job_id
    )
    await _run(queue)
    assert queue.jobs("queue_monitor") == []
    assert queue.one("SELECT count(*) FROM procrastinate_periodic_defers") == 1  # unlinked
    assert queue.one(linked, job_id) == 0
