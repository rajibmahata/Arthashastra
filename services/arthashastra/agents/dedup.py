"""dedup: merges a new transaction into an earlier report of the same payment, or into the
statement line that already has it."""

from __future__ import annotations

import uuid

from arthashastra.agents import matching
from arthashastra.agents.classify import classify
from arthashastra.agents.runtime import agent_task, enqueue, session_scope


@agent_task("dedup", queue="pipeline", entity_arg="transaction_id")
async def dedup(transaction_id: str) -> None:
    async with session_scope() as db:
        survivor = await matching.merge_close(db, uuid.UUID(transaction_id))
        survivor = await matching.merge_statement(db, survivor)
        await enqueue(db, classify, [survivor])
