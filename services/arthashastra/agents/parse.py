"""parse: turns a stored SMS into a transaction and deletes its text.

A wording the parser cannot read keeps the encrypted body (hard rule 2) and raises one alert
per sender and day, so that the template can be fixed and the event parsed again.
"""

from __future__ import annotations

import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from arthashastra.agents import alerts, matching
from arthashastra.agents.dedup import dedup
from arthashastra.agents.runtime import agent_task, enqueue, keys, session_scope
from arthashastra.db.models import RawEvent, User
from arthashastra.parsers.sms.filter import header_code
from arthashastra.parsers.sms.parse import Ignored, ParsedSms, ParseFailed, parse_sms
from arthashastra.security import auth_service
from arthashastra.security.crypto import decrypt


def _parse(body: str, event: RawEvent) -> ParsedSms | Ignored | ParseFailed:
    try:
        return parse_sms(body, event.received_at)
    except Exception:  # a bug in a pattern must not lose the message
        return ParseFailed("parser_error")


async def parse_event(db: AsyncSession, raw_event_id: uuid.UUID) -> None:
    event = await db.get(RawEvent, raw_event_id, with_for_update=True)
    if event is None or event.status != "received":
        return  # deleted, or already handled
    if event.body_enc is None or event.sender is None:
        event.status, event.error = "parse_failed", "body_expired"
        return
    user = await db.get_one(User, event.user_id)
    data_key = auth_service.data_key(keys(), user)
    result = _parse(decrypt(data_key, event.body_enc, column="raw_events.body_enc"), event)
    header = header_code(event.sender)
    if isinstance(result, ParseFailed):
        event.status, event.error = "parse_failed", result.reason
        await alerts.raise_alert(
            db,
            user_id=user.id,
            kind=alerts.PARSE_FAILED,
            ref_table=header,
            ref_id=None,
            due_at=alerts.ist_day(event.created_at),
            payload={"sender": header, "raw_event_id": str(event.id), "reason": result.reason},
        )
        return
    if isinstance(result, ParsedSms):
        added = await matching.record_transaction(db, keys(), user, event, result, header=header)
        if added is not None:
            await enqueue(db, dedup, [added])
        event.status = "parsed"
    else:
        event.status = "ignored"
    event.body_enc = None


@agent_task("parse", queue="parse", entity_arg="raw_event_id")
async def parse(raw_event_id: str) -> None:
    async with session_scope() as db:
        await parse_event(db, uuid.UUID(raw_event_id))
