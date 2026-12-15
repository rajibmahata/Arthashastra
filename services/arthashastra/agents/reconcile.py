"""reconcile: joins the lines of an uploaded statement with the SMS of the same payments."""

from __future__ import annotations

import uuid

from arthashastra.agents import matching
from arthashastra.agents.classify import classify
from arthashastra.agents.runtime import agent_task, enqueue, session_scope
from arthashastra.db.models import Upload


@agent_task("reconcile", queue="pipeline", entity_arg="upload_id")
async def reconcile(upload_id: str) -> None:
    async with session_scope() as db:
        upload = await db.get(Upload, uuid.UUID(upload_id))
        if upload is None or upload.account_id is None:
            return
        for transaction_id in await matching.statement_only(db, upload):
            kept = await matching.merge_statement(db, transaction_id)
            await enqueue(db, classify, [kept])
