"""queue_monitor: every 5 minutes. Recovers stalled jobs and reports a queue in trouble.

It runs inside the worker: if the whole worker is down, only ``/health`` and the container
healthcheck show it.
"""

from __future__ import annotations

from datetime import UTC, datetime

import structlog
from procrastinate import jobs
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from arthashastra.agents import alerts
from arthashastra.agents.app import app
from arthashastra.agents.queue import read_stats
from arthashastra.agents.runtime import RETRY_DELAYS_S, agent_task, session_scope

# The worker sends a heartbeat every 10 seconds.
STALLED_AFTER_S = 60

log = structlog.get_logger()

_FAILED = text(
    "SELECT id, task_name, args FROM procrastinate_jobs WHERE status = 'failed' ORDER BY id"
)


async def recover_stalled() -> None:
    """Jobs left in ``doing`` by a worker that died run again, within the retry limit."""
    manager = app.job_manager
    for job in await manager.get_stalled_jobs(seconds_since_heartbeat=STALLED_AFTER_S):
        give_up = job.attempts >= len(RETRY_DELAYS_S)
        if give_up:
            await manager.finish_job(job, status=jobs.Status.FAILED, delete_job=False)
        else:
            await manager.retry_job(job)
        log.warning("job_stalled", job_id=job.id, agent=job.task_name, retried=not give_up)


async def report(db: AsyncSession) -> None:
    # Safety net: a failed job always has an alert, also when the wrapper never ran (unknown
    # task, repeated crash) or could not write it. Existing alerts are left alone.
    for row in (await db.execute(_FAILED)).all():
        await alerts.job_failed(db, job_id=row.id, agent=row.task_name, args=row.args)

    stats = await read_stats(db)
    if not stats.stale:
        return
    log.error("queue_stale", depth=stats.depth, oldest_pending_age_s=stats.oldest_pending_age_s)
    user_id = await alerts.first_user(db)
    if user_id is not None:
        await alerts.raise_alert(
            db,
            user_id=user_id,
            kind=alerts.QUEUE_STALE,
            ref_table="queue_monitor",
            ref_id=None,
            due_at=alerts.ist_day(datetime.now(UTC)),
            payload={"depth": stats.depth, "oldest_pending_age_s": stats.oldest_pending_age_s},
        )


# High priority, so a backlog cannot delay the job that reports it.
@app.periodic(cron="*/5 * * * *", tzinfo="Asia/Kolkata")
@agent_task("queue_monitor", queue="periodic", priority=10, queueing_lock="queue_monitor")
async def queue_monitor(timestamp: int) -> None:
    await recover_stalled()
    async with session_scope() as db:
        await report(db)
