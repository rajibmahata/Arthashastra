"""/ingest: bank SMS from the Android companion. Device token only.

Messages that are not from a bank header, and OTP messages, are counted and dropped (plan M3
D1). The rest are stored encrypted; the HMAC of sender, body and time makes a re-sent batch
change nothing (AC2.2). Events and their jobs are written in one transaction (D3).
"""

from __future__ import annotations

import json
from collections.abc import Callable, Coroutine
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.routing import APIRoute
from sqlalchemy.dialects.postgresql import insert

from arthashastra.agents.ingest import ingest as ingest_agent
from arthashastra.agents.runtime import enqueue
from arthashastra.api.deps import Context, CurrentDevice
from arthashastra.api.schemas.ingest import IngestCounts, SmsBatch
from arthashastra.db.models import RawEvent, User
from arthashastra.parsers.sms.filter import bank_header, header_code, is_otp
from arthashastra.security import auth_service
from arthashastra.security.crypto import encrypt
from arthashastra.security.ratelimit import INGEST_LIMIT, device_key, limiter

MAX_BODY_BYTES = 1_000_000  # Caddy has the same limit (infra/Caddyfile)


class _CappedRoute(APIRoute):
    """Stops reading a request body past the limit, with or without a Content-Length."""

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handle = super().get_route_handler()

        async def capped(request: Request) -> Response:
            chunks: list[bytes] = []
            size = 0
            async for chunk in request.stream():
                size += len(chunk)
                if size > MAX_BODY_BYTES:
                    raise HTTPException(413, "Send at most 1 MB in one request")
                chunks.append(chunk)
            request._body = b"".join(chunks)  # what request.body() returns from now on
            return await handle(request)

        return capped


router = APIRouter(prefix="/ingest", tags=["ingest"], route_class=_CappedRoute)


@router.post("/sms", response_model=IngestCounts, status_code=202)
@limiter.limit(INGEST_LIMIT, key_func=device_key)
async def ingest_sms(
    request: Request, body: SmsBatch, device: CurrentDevice, c: Context
) -> IngestCounts:
    if body.device_id != device.id:
        raise HTTPException(403, "The device_id does not match the device token")
    user = await c.db.get_one(User, device.user_id)
    data_key = auth_service.data_key(c.keys, user)

    rows: list[dict[str, Any]] = []
    rejected_sender = rejected_otp = 0
    for message in body.messages:
        sender = bank_header(message.sender)
        if sender is None:
            rejected_sender += 1
            continue
        if is_otp(message.body):
            rejected_otp += 1
            continue
        received_at = message.received_at.astimezone(UTC)
        # The 6 character header, so another operator prefix is not a new message.
        identity = json.dumps([header_code(sender), message.body, received_at.isoformat()])
        rows.append(
            {
                "user_id": user.id,
                "source": "sms",
                "sender": sender,
                "body_enc": encrypt(data_key, message.body, column="raw_events.body_enc"),
                "body_hmac": c.keys.token_hash(identity, purpose="raw_events.body_hmac"),
                "received_at": received_at,
                "status": "received",
            }
        )

    added = []
    if rows:
        # One order for every request, so two copies of a batch cannot deadlock.
        rows.sort(key=lambda row: row["body_hmac"])
        added = list(
            await c.db.scalars(
                insert(RawEvent)
                .on_conflict_do_nothing(index_elements=["user_id", "body_hmac"])
                .returning(RawEvent.id),
                rows,
            )
        )
        await enqueue(c.db, ingest_agent, added)
    device.last_seen_at = datetime.now(UTC)
    await c.db.commit()
    return IngestCounts(
        accepted=len(added),
        duplicate=len(rows) - len(added),
        rejected_sender=rejected_sender,
        rejected_otp=rejected_otp,
    )
