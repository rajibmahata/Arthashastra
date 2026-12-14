"""housekeeping: every hour. Removes data that is past its retention limit.

- SMS bodies stored more than 29 days ago, so that with the hourly run none is kept 30 days
  (D7: from storage, not from arrival on the phone)
- sessions revoked or expired more than 30 days ago
- audit rows older than 2 years (the only change the audit trigger allows, D6)
- finished jobs older than 7 days (a failed job keeps its alert)
"""

from __future__ import annotations

import structlog
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from arthashastra.agents.app import app
from arthashastra.agents.runtime import agent_task, session_scope

KEEP_JOBS_HOURS = 7 * 24

log = structlog.get_logger()

_PURGES = {
    "sms_bodies": text(
        "UPDATE raw_events SET body_enc = NULL, updated_at = now() "
        "WHERE body_enc IS NOT NULL AND created_at < now() - interval '29 days'"
    ),
    "sessions": text(
        "DELETE FROM sessions WHERE revoked_at < now() - interval '30 days' "
        "OR expires_at < now() - interval '30 days'"
    ),
    "audit_rows": text("DELETE FROM audit_log WHERE created_at < now() - interval '2 years'"),
}


async def purge(db: AsyncSession) -> dict[str, int]:
    counts: dict[str, int] = {}
    for name, statement in _PURGES.items():
        result = await db.execute(statement)
        counts[name] = result.rowcount  # type: ignore[attr-defined]
    return counts


@app.periodic(cron="0 * * * *", tzinfo="Asia/Kolkata")
@agent_task("housekeeping", queue="periodic", queueing_lock="housekeeping")
async def housekeeping(timestamp: int) -> None:
    async with session_scope() as db:
        counts = await purge(db)
    await app.job_manager.delete_old_jobs(
        nb_hours=KEEP_JOBS_HOURS,
        include_failed=True,
        include_cancelled=True,
        include_aborted=True,
    )
    log.info("housekeeping_done", **counts)
