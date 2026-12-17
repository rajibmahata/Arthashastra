"""The inbox (docs/12, M13): how a result reaches the devices when the phone cannot run the app.

An iPhone Shortcut forwards a bank SMS with a device token. The server reads it only for the
length of the request, parses it with the same code as /process/sms, seals the result to the
user's inbox public key and keeps the sealed bytes until a device collects them (or 14 days
pass). The text itself is never stored and never logged. The private key is derived from the
Data Key on the devices, so the server cannot open what it holds.
"""

from __future__ import annotations

import base64
import hashlib
import json
from datetime import UTC, datetime

import structlog
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from nacl.public import PublicKey, SealedBox
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert

from arthashastra.api.capped import capped_route
from arthashastra.api.deps import Context, CurrentDevice, CurrentPrincipal, current_principal
from arthashastra.api.routers.process import sms_result
from arthashastra.api.schemas.inbox import (
    AckIn,
    AckOut,
    InboxItemOut,
    InboxKeyIn,
    InboxOut,
    ShortcutIn,
    ShortcutOut,
)
from arthashastra.db.models import InboxItem, InboxKey
from arthashastra.parsers.sms.filter import header_code
from arthashastra.security.ratelimit import PROCESS_LIMIT, SYNC_LIMIT, device_key, limiter

log = structlog.get_logger()
SEAL_VERSION = b"\x01"  # the same one byte prefix as the other sealed blobs
SHORTCUT_MAX_BYTES = 16 * 1024
PAGE = 100

router = APIRouter(prefix="/inbox", tags=["inbox"], dependencies=[Depends(current_principal)])
shortcut_router = APIRouter(
    prefix="/shortcut",
    tags=["shortcut"],
    route_class=capped_route(SHORTCUT_MAX_BYTES, "Message too large"),
)


def source_hash(sender: str, received_at: datetime, body: str) -> str:
    """Same value as sourceHash() in packages/core (agents/capture.ts): sender in upper case,
    the time as JavaScript prints it (UTC, milliseconds), then the text."""
    utc = received_at.astimezone(UTC)
    stamp = utc.strftime("%Y-%m-%dT%H:%M:%S.") + f"{utc.microsecond // 1000:03d}Z"
    return hashlib.sha256(f"sms\n{sender.upper()}\n{stamp}\n{body}".encode()).hexdigest()


def seal(public_key: bytes, payload: dict[str, object]) -> bytes:
    raw = json.dumps(payload, separators=(",", ":"), default=str).encode()
    sealed: bytes = SealedBox(PublicKey(public_key)).encrypt(raw)
    return SEAL_VERSION + sealed


@shortcut_router.post("/sms", response_model=ShortcutOut)
@limiter.limit(PROCESS_LIMIT, key_func=device_key)
async def shortcut_sms(
    request: Request, body: ShortcutIn, device: CurrentDevice, c: Context
) -> ShortcutOut:
    key = await c.db.scalar(select(InboxKey.public_key).where(InboxKey.user_id == device.user_id))
    if key is None:
        raise HTTPException(
            409, "Open Arthashastra on one of your devices once, then send this message again."
        )
    result = sms_result(0, body.sender, body.body, body.received_at)
    if result.status in ("filtered", "ignored"):
        log.info("shortcut", status=result.status)
        return ShortcutOut(status=result.status, reason=result.reason)
    digest = source_hash(body.sender, body.received_at, body.body)
    base: dict[str, object] = {"v": 1, "source_hash": digest}
    if result.status == "parsed" and result.transaction is not None:
        payload = {
            **base,
            "kind": "parsed",
            "header": header_code(body.sender),
            "transaction": result.transaction.model_dump(mode="json"),
        }
    else:
        if not c.settings.inbox_keep_failed:
            log.info("shortcut", status="failed", kept=False)
            return ShortcutOut(status="failed", reason=result.reason)
        payload = {
            **base,
            "kind": "failed",
            "sender": body.sender,
            "body": body.body,
            "received_at": body.received_at.isoformat(),
            "reason": result.reason or "unknown",
        }
    dedupe = c.keys.token_hash(digest, purpose="inbox.dedupe")
    stmt = (
        insert(InboxItem)
        .values(user_id=device.user_id, dedupe_hash=dedupe, ciphertext=seal(key, payload))
        .on_conflict_do_nothing(constraint="uq_inbox_items_user_id_dedupe_hash")
        .returning(InboxItem.id)
    )
    stored = await c.db.scalar(stmt)
    await c.db.commit()
    log.info("shortcut", status="queued" if stored else "duplicate", kind=payload["kind"])
    if stored is None:
        return ShortcutOut(status="duplicate")
    return ShortcutOut(status="queued" if payload["kind"] == "parsed" else "failed_queued")


@router.put("/key", status_code=204)
@limiter.limit(SYNC_LIMIT)
async def put_key(request: Request, body: InboxKeyIn, p: CurrentPrincipal, c: Context) -> Response:
    raw = base64.b64decode(body.public_key)
    stmt = insert(InboxKey).values(user_id=p.user.id, public_key=raw)
    stmt = stmt.on_conflict_do_update(
        index_elements=[InboxKey.user_id],
        set_={"public_key": raw, "updated_at": datetime.now(UTC)},
    )
    await c.db.execute(stmt)
    await c.db.commit()
    return Response(status_code=204)


@router.get("", response_model=InboxOut)
@limiter.limit(SYNC_LIMIT)
async def list_items(
    request: Request, p: CurrentPrincipal, c: Context, limit: int = Query(PAGE, ge=1, le=PAGE)
) -> InboxOut:
    rows = (
        await c.db.scalars(
            select(InboxItem)
            .where(InboxItem.user_id == p.user.id)
            .order_by(InboxItem.created_at, InboxItem.id)
            .limit(limit + 1)
        )
    ).all()
    return InboxOut(
        items=[
            InboxItemOut(
                id=r.id, created_at=r.created_at, ciphertext=base64.b64encode(r.ciphertext).decode()
            )
            for r in rows[:limit]
        ],
        more=len(rows) > limit,
    )


@router.post("/ack", response_model=AckOut)
@limiter.limit(SYNC_LIMIT)
async def ack(request: Request, body: AckIn, p: CurrentPrincipal, c: Context) -> AckOut:
    done = await c.db.execute(
        delete(InboxItem).where(InboxItem.user_id == p.user.id, InboxItem.id.in_(body.ids))
    )
    await c.db.commit()
    return AckOut(removed=int(getattr(done, "rowcount", 0) or 0))
