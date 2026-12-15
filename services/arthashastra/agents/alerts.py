"""Alerts raised by the runtime. Payloads hold ids, numbers and codes only.

One alert per subject and Indian calendar day: the unique key of the alerts table makes a
second write do nothing, so an agent can safely raise the same alert again.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from arthashastra.db.models import Alert, RawEvent, Transaction, Upload, User

IST = ZoneInfo("Asia/Kolkata")
JOB_FAILED = "job_failed"
QUEUE_STALE = "queue_stale"
PARSE_FAILED = "parse_failed"

_DEFERRED_AT = text(
    "SELECT min(at) FROM procrastinate_events WHERE job_id = :job_id AND type = 'deferred'"
)
# Entity argument of a job, and the table whose row names the user.
ENTITIES: dict[str, type[RawEvent] | type[Transaction] | type[Upload]] = {
    "raw_event_id": RawEvent,
    "transaction_id": Transaction,
    "upload_id": Upload,
}


def ist_day(at: datetime) -> datetime:
    """Midnight IST of the day ``at`` falls on."""
    return at.astimezone(IST).replace(hour=0, minute=0, second=0, microsecond=0)


async def _user_for(db: AsyncSession, args: dict[str, Any]) -> tuple[uuid.UUID | None, str | None]:
    """(user to tell, entity id). D5: without a user row, the first created user."""
    for name, model in ENTITIES.items():
        raw = args.get(name)
        if raw is None:
            continue
        try:
            entity_id = uuid.UUID(str(raw))
        except ValueError:
            break
        owner = await db.scalar(select(model.user_id).where(model.id == entity_id))
        return owner or await first_user(db), str(entity_id)
    return await first_user(db), None


async def first_user(db: AsyncSession) -> uuid.UUID | None:
    return await db.scalar(select(User.id).order_by(User.created_at, User.id).limit(1))


async def raise_alert(
    db: AsyncSession,
    *,
    user_id: uuid.UUID,
    kind: str,
    ref_table: str,
    ref_id: uuid.UUID | None,
    due_at: datetime,
    payload: dict[str, Any],
) -> None:
    await db.execute(
        insert(Alert)
        .values(
            user_id=user_id,
            kind=kind,
            ref_table=ref_table,
            ref_id=ref_id,
            due_at=due_at,
            payload=payload,
            status="pending",
        )
        .on_conflict_do_nothing()
    )


async def job_failed(db: AsyncSession, *, job_id: int, agent: str, args: dict[str, Any]) -> bool:
    """Tell the user that a job gave up. False if there is no user to tell."""
    user_id, entity_id = await _user_for(db, args)
    if user_id is None:
        return False
    # The deferral time, so every attempt to report this job names the same day.
    deferred = await db.scalar(_DEFERRED_AT, {"job_id": job_id})
    payload: dict[str, Any] = {"agent": agent, "job_id": job_id}
    if entity_id is not None:
        payload["entity_id"] = entity_id
    await raise_alert(
        db,
        user_id=user_id,
        kind=JOB_FAILED,
        ref_table=agent[:64],
        ref_id=uuid.UUID(entity_id) if entity_id else None,
        due_at=ist_day(deferred or datetime.now(UTC)),
        payload=payload,
    )
    return True
