"""ingest: takes over a stored event. Queued by the API in the transaction that stored it.

It queues the parse job in the same transaction.
"""

from __future__ import annotations

import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from arthashastra.agents.parse import parse
from arthashastra.agents.runtime import agent_task, enqueue, session_scope
from arthashastra.db.models import RawEvent


async def hand_over(db: AsyncSession, raw_event_id: uuid.UUID) -> None:
    event = await db.get(RawEvent, raw_event_id, with_for_update=True)
    if event is None or event.status != "received":
        return  # deleted, or already handled
    await enqueue(db, parse, [event.id])


@agent_task("ingest", queue="ingest", entity_arg="raw_event_id")
async def ingest(raw_event_id: str) -> None:
    async with session_scope() as db:
        await hand_over(db, uuid.UUID(raw_event_id))
