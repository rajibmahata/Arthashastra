"""/me and /sessions for the signed-in user."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from arthashastra.api.deps import Context, CurrentPrincipal, current_principal
from arthashastra.api.schemas.auth import DeleteMeIn, MeOut, SessionOut
from arthashastra.db.models import User
from arthashastra.security import auth_service, recovery
from arthashastra.security.ratelimit import AUTH_LIMIT, limiter

router = APIRouter(tags=["me"], dependencies=[Depends(current_principal)])


@router.get("/me", response_model=MeOut)
async def me(p: CurrentPrincipal, c: Context) -> MeOut:
    return MeOut(
        role=p.user.role,
        recovery_mode=p.user.recovery_mode,
        must_change_password=p.user.must_change_password,
        id=p.user.id,
        email=auth_service.masked_email(c.keys, p.user),
        created_at=p.user.created_at,
        passkeys=await auth_service.passkey_count(c.db, p.user.id),
        recovery_codes_left=await auth_service.recovery_codes_left(c.db, p.user.id),
    )


@router.get("/sessions", response_model=list[SessionOut])
async def sessions(p: CurrentPrincipal, c: Context) -> list[SessionOut]:
    return [
        SessionOut(
            id=s.id,
            auth_method=s.auth_method,
            created_at=s.created_at,
            last_used_at=s.last_used_at,
            expires_at=s.expires_at,
            current=s.id == p.session.id,
        )
        for s in await auth_service.list_sessions(c.db, p.user.id)
    ]


@router.delete("/sessions/{session_id}", status_code=204)
async def revoke_session(session_id: uuid.UUID, p: CurrentPrincipal, c: Context) -> Response:
    if not await auth_service.revoke_session(c, p.user.id, session_id):
        raise HTTPException(404, "Not found")  # other users data is a 404, never a 403
    await c.db.commit()
    return Response(status_code=204)


@router.delete("/me", status_code=204)
@limiter.limit(AUTH_LIMIT)
async def delete_me(
    request: Request, body: DeleteMeIn, p: CurrentPrincipal, c: Context
) -> Response:
    """Removes the account, wrapped keys, devices and sync records (AC16.2). Needs the auth key,
    so a stolen access token alone cannot erase the account."""
    user = await c.db.get(User, p.user.id, with_for_update=True, populate_existing=True)
    assert user is not None  # noqa: S101 - the principal exists
    try:
        await auth_service.confirm_auth_key(c, user, body.auth_key, "account_delete")
    except auth_service.AuthFailed:
        await c.db.commit()  # keep the failed-attempt count
        raise HTTPException(401, "Not confirmed") from None
    await recovery.delete_account(c, user)
    await c.db.commit()
    return Response(status_code=204)
