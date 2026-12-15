"""Queue stored events again, for the CLI (plan M4 D6 and D7)."""

from __future__ import annotations

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from arthashastra.agents.parse import parse
from arthashastra.agents.runtime import enqueue
from arthashastra.db.models import RawEvent

# Events that a waiting or running job will still handle.
_BUSY = text(
    "SELECT args->>'raw_event_id' FROM procrastinate_jobs "
    "WHERE status IN ('todo', 'doing') AND args->>'raw_event_id' IS NOT NULL"
)


async def requeue_received(db: AsyncSession) -> tuple[int, int]:
    """Events still ``received`` with no job: (queued, body already deleted)."""
    busy = set(await db.scalars(_BUSY))
    events = await db.scalars(
        select(RawEvent)
        .where(RawEvent.status == "received", RawEvent.source == "sms")
        .with_for_update(skip_locked=True)
    )
    waiting, expired = [], 0
    for event in events:
        if str(event.id) in busy:
            continue
        if event.body_enc is None:
            event.status, event.error = "parse_failed", "body_expired"
            expired += 1
        else:
            waiting.append(event.id)
    return await enqueue(db, parse, waiting), expired


async def reparse_failed(db: AsyncSession) -> int:
    """After a template fix: failed events that still have their body."""
    events = await db.scalars(
        select(RawEvent)
        .where(
            RawEvent.status == "parse_failed",
            RawEvent.source == "sms",
            RawEvent.body_enc.is_not(None),
        )
        .with_for_update(skip_locked=True)
    )
    ids = []
    for event in events:
        event.status, event.error = "received", None
        ids.append(event.id)
    return await enqueue(db, parse, ids)
