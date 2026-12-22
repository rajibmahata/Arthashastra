"""/keys: change the password and store wrapped keys. Opaque to the server."""

from __future__ import annotations

import base64
import re

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import func, select

from arthashastra.api.deps import Context, CurrentPrincipal, FreshPrincipal, current_principal
from arthashastra.api.schemas.auth import PasswordChangeIn, WrappedKeyIn
from arthashastra.db.models import User, WrappedKey
from arthashastra.security import audit, auth_service, recovery
from arthashastra.security.ratelimit import AUTH_LIMIT, limiter

router = APIRouter(prefix="/keys", tags=["keys"], dependencies=[Depends(current_principal)])

_KIND = re.compile(r"^(passkey:[A-Za-z0-9_\-]{1,64}|code|admin)$")
MAX_KEYS = 20  # password, code or admin, and one per passkey


@router.post("/password", status_code=204)
@limiter.limit(AUTH_LIMIT)
async def change_password(
    request: Request, body: PasswordChangeIn, p: CurrentPrincipal, c: Context
) -> Response:
    """The device unwrapped the DK with the old key and sends it locked with the new one.
    Data stays readable on every device (AC-K3). Other sessions stay signed in."""
    user = await c.db.get(User, p.user.id, with_for_update=True, populate_existing=True)
    assert user is not None  # noqa: S101 - the principal exists
    try:
        await recovery.change_password(
            c,
            user,
            current_auth_key=body.current_auth_key,
            auth_key=body.auth_key,
            kdf_salt=base64.b64decode(body.kdf_salt),
            kdf_params=body.kdf_params.model_dump(),
            dk_by_password=base64.b64decode(body.dk_by_password),
        )
    except auth_service.AuthFailed:
        await c.db.commit()  # keep the failed-attempt count
        raise HTTPException(401, "Current password is not right") from None
    except auth_service.BadKeyBlob as exc:
        raise HTTPException(422, str(exc)) from None
    await c.db.commit()
    return Response(status_code=204)


@router.put("/{kind}", status_code=204)
async def put_key(kind: str, body: WrappedKeyIn, p: FreshPrincipal, c: Context) -> Response:
    """Store or replace the passkey, code or admin blob. The admin blob is refused in
    "Only I can recover" mode (AC-K5); the code blob is refused in admin mode."""
    if not _KIND.fullmatch(kind):
        raise HTTPException(404, "Unknown key kind")
    if (kind == "admin" and p.user.recovery_mode != "admin") or (
        kind == "code" and p.user.recovery_mode != "code"
    ):
        raise HTTPException(409, "Not allowed in this recovery mode")
    try:
        blob = auth_service.check_blob(base64.b64decode(body.blob), sealed=kind == "admin")
    except auth_service.BadKeyBlob as exc:
        raise HTTPException(422, str(exc)) from None
    row = await c.db.scalar(
        select(WrappedKey)
        .where(WrappedKey.user_id == p.user.id, WrappedKey.kind == kind)
        .with_for_update()
    )
    if row is None:
        held = await c.db.scalar(
            select(func.count()).select_from(WrappedKey).where(WrappedKey.user_id == p.user.id)
        )
        if (held or 0) >= MAX_KEYS:
            raise HTTPException(409, "Too many keys are stored")
        c.db.add(WrappedKey(user_id=p.user.id, kind=kind, blob=blob))
    else:
        row.blob = blob
        row.version += 1
    await audit.record(
        c.db, c.keys, action="wrapped_key_stored", user_id=p.user.id, ip=c.ip,
        detail={"kind": kind.split(":")[0]},
    )  # fmt: skip
    await c.db.commit()
    return Response(status_code=204)
