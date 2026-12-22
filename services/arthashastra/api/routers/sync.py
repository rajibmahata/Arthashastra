"""/sync: store and hand out ciphertext change records and snapshots (docs/12 section 5).

The server sees user, device, size and time. It never decrypts, parses or logs a record.
"""

from __future__ import annotations

import base64
import binascii
import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import delete, func, select, text

from arthashastra.api.capped import capped_route
from arthashastra.api.deps import Context, CurrentPrincipal, current_principal
from arthashastra.api.errors import ProblemError
from arthashastra.api.schemas.sync import (
    PulledRecord,
    PullOut,
    PushIn,
    PushOut,
    SnapshotIn,
    SnapshotOut,
)
from arthashastra.db.models import Device, SyncPush, SyncRecord, SyncSnapshot
from arthashastra.security import audit
from arthashastra.security.ratelimit import SYNC_LIMIT, limiter

PUSH_MAX_BYTES = 8 * 1024 * 1024
SNAPSHOT_MAX_BYTES = 32 * 1024 * 1024
PAGE_MAX = 500
MIN_RECORD = 40  # version byte, nonce and tag at least

router = APIRouter(prefix="/sync", tags=["sync"], dependencies=[Depends(current_principal)])
push_router = APIRouter(
    prefix="/sync",
    tags=["sync"],
    dependencies=[Depends(current_principal)],
    route_class=capped_route(PUSH_MAX_BYTES, "Push is too large; send fewer records"),
)
snapshot_router = APIRouter(
    prefix="/sync",
    tags=["sync"],
    dependencies=[Depends(current_principal)],
    route_class=capped_route(SNAPSHOT_MAX_BYTES, "Snapshot is too large"),
)


def _decode(value: str) -> bytes:
    try:
        raw = base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, "Records must be base64") from None
    if len(raw) < MIN_RECORD or raw[0] != 1:
        raise HTTPException(422, "Not a sync record")
    return raw


async def _lock_user(c: Context, user_id: uuid.UUID) -> None:
    """One push or snapshot per user at a time, so a retry cannot race its first try."""
    await c.db.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))"), {"k": f"sync:{user_id}"}
    )


async def _check_quota(c: Context, user_id: uuid.UUID, incoming: int) -> None:
    """One account cannot fill the disk of the server. A snapshot frees the records it holds."""
    records = await c.db.scalar(
        select(func.coalesce(func.sum(SyncRecord.size), 0)).where(SyncRecord.user_id == user_id)
    )
    snapshot = await c.db.scalar(
        select(func.coalesce(func.sum(func.octet_length(SyncSnapshot.ciphertext)), 0)).where(
            SyncSnapshot.user_id == user_id
        )
    )
    if int(records or 0) + int(snapshot or 0) + incoming > c.settings.sync_quota_mb * 1024 * 1024:
        raise ProblemError(
            413,
            "urn:arthashastra:problem:sync-quota",
            "Sync storage is full",
            "This account has used its sync storage on the server.",
        )


@push_router.post("/push", response_model=PushOut)
@limiter.limit(SYNC_LIMIT)
async def push(request: Request, body: PushIn, p: CurrentPrincipal, c: Context) -> PushOut:
    """Idempotent: the same key returns the same seqs and stores nothing twice (rule 7)."""
    device = await c.db.get(Device, body.device_id)
    if device is None or device.user_id != p.user.id or device.revoked_at is not None:
        raise HTTPException(404, "Not found")
    device.last_seen_at = datetime.now(UTC)
    raws = [_decode(r) for r in body.records]
    await _lock_user(c, p.user.id)
    earlier = await c.db.scalar(
        select(SyncPush).where(
            SyncPush.user_id == p.user.id, SyncPush.idempotency_key == body.idempotency_key
        )
    )
    if earlier is not None:
        found = await c.db.scalars(
            select(SyncRecord.seq)
            .where(
                SyncRecord.user_id == p.user.id,
                SyncRecord.seq.between(earlier.first_seq, earlier.last_seq),
                SyncRecord.device_id == body.device_id,
            )
            .order_by(SyncRecord.seq)
        )
        await c.db.rollback()
        return PushOut(seqs=list(found), replayed=True)
    await _check_quota(c, p.user.id, sum(len(r) for r in raws))
    rows = [
        SyncRecord(user_id=p.user.id, device_id=body.device_id, ciphertext=r, size=len(r))
        for r in raws
    ]
    c.db.add_all(rows)
    await c.db.flush()
    seqs = [r.seq for r in rows]
    c.db.add(
        SyncPush(
            user_id=p.user.id,
            idempotency_key=body.idempotency_key,
            first_seq=min(seqs),
            last_seq=max(seqs),
        )
    )
    await c.db.commit()
    return PushOut(seqs=seqs, replayed=False)


@router.get("/pull", response_model=PullOut)
@limiter.limit(SYNC_LIMIT)
async def pull(
    request: Request,
    p: CurrentPrincipal,
    c: Context,
    since: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=PAGE_MAX)] = PAGE_MAX,
) -> PullOut:
    rows = (
        await c.db.scalars(
            select(SyncRecord)
            .where(SyncRecord.user_id == p.user.id, SyncRecord.seq > since)
            .order_by(SyncRecord.seq)
            .limit(limit + 1)
        )
    ).all()
    more = len(rows) > limit
    page = rows[:limit]
    snapshot_upto = await c.db.scalar(
        select(func.max(SyncSnapshot.upto_seq)).where(SyncSnapshot.user_id == p.user.id)
    )
    return PullOut(
        records=[
            PulledRecord(
                seq=r.seq,
                device_id=r.device_id,
                ciphertext=base64.b64encode(r.ciphertext).decode(),
            )
            for r in page
        ],
        next_seq=page[-1].seq if page else since,
        has_more=more,
        snapshot_upto=snapshot_upto,
    )


@snapshot_router.put("/snapshot", status_code=204)
@limiter.limit(SYNC_LIMIT)
async def put_snapshot(request: Request, body: SnapshotIn, p: CurrentPrincipal, c: Context) -> None:
    """Replaces older snapshots and deletes the records the snapshot already contains."""
    raw = _decode(body.ciphertext)
    await _lock_user(c, p.user.id)
    newest = await c.db.scalar(
        select(func.max(SyncRecord.seq)).where(SyncRecord.user_id == p.user.id)
    )
    current = await c.db.scalar(
        select(func.max(SyncSnapshot.upto_seq)).where(SyncSnapshot.user_id == p.user.id)
    )
    if body.upto_seq > max(newest or 0, current or 0):
        raise HTTPException(409, "upto_seq is ahead of the stored records")
    if current is not None and body.upto_seq <= current:
        raise HTTPException(409, "A newer snapshot exists")
    c.db.add(SyncSnapshot(user_id=p.user.id, upto_seq=body.upto_seq, ciphertext=raw))
    await c.db.flush()
    await c.db.execute(
        delete(SyncSnapshot).where(
            SyncSnapshot.user_id == p.user.id, SyncSnapshot.upto_seq < body.upto_seq
        )
    )
    await c.db.execute(
        delete(SyncRecord).where(SyncRecord.user_id == p.user.id, SyncRecord.seq <= body.upto_seq)
    )
    await audit.record(
        c.db, c.keys, action="sync_snapshot", user_id=p.user.id, ip=c.ip,
        detail={"upto_seq": body.upto_seq, "bytes": len(raw)},
    )  # fmt: skip
    await c.db.commit()


@router.get("/snapshot", response_model=SnapshotOut)
@limiter.limit(SYNC_LIMIT)
async def get_snapshot(request: Request, p: CurrentPrincipal, c: Context) -> SnapshotOut:
    row = await c.db.scalar(
        select(SyncSnapshot)
        .where(SyncSnapshot.user_id == p.user.id)
        .order_by(SyncSnapshot.upto_seq.desc())
        .limit(1)
    )
    if row is None:
        raise HTTPException(404, "No snapshot")
    return SnapshotOut(upto_seq=row.upto_seq, ciphertext=base64.b64encode(row.ciphertext).decode())
