"""/admin: recovery requests and users. Role admin only; there is no financial data to show."""

from __future__ import annotations

import base64
import uuid

from fastapi import APIRouter, HTTPException, Response

from arthashastra.api.deps import AdminPrincipal, Context
from arthashastra.api.schemas.auth import (
    AdminBlobOut,
    AdminCompleteIn,
    AdminRequestOut,
    AdminUserOut,
)
from arthashastra.security import auth_service, recovery

router = APIRouter(prefix="/admin", tags=["admin"])


def _state(exc: recovery.RecoveryError) -> HTTPException:
    return HTTPException(409, str(exc))


@router.get("/recovery", response_model=list[AdminRequestOut])
async def list_requests(p: AdminPrincipal, c: Context) -> list[AdminRequestOut]:
    return [
        AdminRequestOut(
            id=r.id, user=masked, status=r.status, created_at=r.created_at, expires_at=r.expires_at
        )
        for r, masked in await recovery.list_requests(c)
    ]


@router.post("/recovery/{request_id}/approve", status_code=204)
async def approve(request_id: uuid.UUID, p: AdminPrincipal, c: Context) -> Response:
    try:
        await recovery.approve(c, p.user, request_id)
    except recovery.RecoveryError as exc:
        await c.db.commit()
        raise _state(exc) from None
    await c.db.commit()
    return Response(status_code=204)


@router.get("/recovery/{request_id}/blob", response_model=AdminBlobOut)
async def blob(request_id: uuid.UUID, p: AdminPrincipal, c: Context) -> AdminBlobOut:
    try:
        found = await recovery.blob(c, p.user, request_id)
    except recovery.RecoveryError as exc:
        await c.db.commit()
        raise _state(exc) from None
    await c.db.commit()
    return AdminBlobOut(dk_by_admin=base64.b64encode(found).decode())


@router.post("/recovery/{request_id}/complete", status_code=204)
async def complete(
    request_id: uuid.UUID, body: AdminCompleteIn, p: AdminPrincipal, c: Context
) -> Response:
    try:
        await recovery.complete(
            c,
            p.user,
            request_id,
            auth_key=body.auth_key,
            kdf_salt=base64.b64decode(body.kdf_salt),
            kdf_params=body.kdf_params.model_dump(),
            dk_by_password=base64.b64decode(body.dk_by_password),
        )
    except recovery.RecoveryError as exc:
        await c.db.commit()
        raise _state(exc) from None
    except auth_service.BadKeyBlob as exc:
        raise HTTPException(422, str(exc)) from None
    await c.db.commit()
    return Response(status_code=204)


@router.post("/recovery/{request_id}/reject", status_code=204)
async def reject(request_id: uuid.UUID, p: AdminPrincipal, c: Context) -> Response:
    try:
        await recovery.reject(c, p.user, request_id)
    except recovery.RecoveryError as exc:
        await c.db.commit()
        raise _state(exc) from None
    await c.db.commit()
    return Response(status_code=204)


@router.get("/users", response_model=list[AdminUserOut])
async def users(p: AdminPrincipal, c: Context) -> list[AdminUserOut]:
    return [AdminUserOut(**row) for row in await recovery.list_users(c)]
