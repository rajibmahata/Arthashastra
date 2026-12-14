"""Queue figures shared by ``/health`` and the queue monitor."""

from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession

STALE_AFTER_S = 600  # docs/05: alert if the oldest pending job is over 10 minutes

# A job waits since its scheduled time, or since it was deferred when it has none. Jobs
# scheduled for later are not pending.
_STATS = text(
    """
    SELECT count(*) FILTER (WHERE j.status = 'todo') AS depth,
           coalesce(max(extract(epoch FROM now() - coalesce(
               j.scheduled_at,
               (SELECT min(e.at) FROM procrastinate_events e
                 WHERE e.job_id = j.id AND e.type = 'deferred')
           ))) FILTER (WHERE j.status = 'todo'), 0) AS age,
           count(*) FILTER (WHERE j.status = 'failed') AS failed
    FROM procrastinate_jobs j
    WHERE j.status = 'failed'
       OR (j.status = 'todo' AND (j.scheduled_at IS NULL OR j.scheduled_at <= now()))
    """
)


@dataclass(frozen=True)
class QueueStats:
    depth: int = 0
    oldest_pending_age_s: int = 0
    failed: int = 0

    @property
    def stale(self) -> bool:
        return self.oldest_pending_age_s > STALE_AFTER_S


async def read_stats(db: AsyncConnection | AsyncSession) -> QueueStats:
    row = (await db.execute(_STATS)).one()
    return QueueStats(depth=int(row.depth), oldest_pending_age_s=int(row.age), failed=row.failed)
