"""/recovery: forgot password. The user side of the flows in docs/12."""

from __future__ import annotations

import base64
import uuid
from typing import Annotated, Literal, cast

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Request, Response

from arthashastra.api.deps import Context
from arthashastra.api.schemas.auth import (
    RecoveryRequestIn,
    RecoveryResetIn,
    RecoveryStatusOut,
    RecoveryVerifiedOut,
    RecoveryVerifyIn,
)
from arthashastra.notify import email as mailer
from arthashastra.security import auth_service, recovery
from arthashastra.security.ratelimit import AUTH_LIMIT, RECOVERY_LIMIT, limiter

router = APIRouter(prefix="/recovery", tags=["recovery"])
FAILED = "That code did not work. Ask for a new one."


@router.post("/request", status_code=204)
@limiter.limit(RECOVERY_LIMIT)
async def request_code(
    request: Request, body: RecoveryRequestIn, c: Context, after: BackgroundTasks
) -> Response:
    """Always 204, whether or not the email has an account. A code goes out only if it does, and
    only after the answer, so the time taken does not tell either."""
    mail = await recovery.request_code(c, body.email)
    await c.db.commit()
    if mail is not None:
        after.add_task(mailer.send_email, c.settings, mail.to, mail.subject, mail.body)
    return Response(status_code=204)


@router.post("/verify", response_model=RecoveryVerifiedOut)
@limiter.limit(AUTH_LIMIT)
async def verify(request: Request, body: RecoveryVerifyIn, c: Context) -> RecoveryVerifiedOut:
    try:
        result = await recovery.verify_code(c, body.email, body.code)
    except auth_service.AuthFailed:
        await c.db.commit()  # keep the attempt count
        raise HTTPException(400, FAILED) from None
    await c.db.commit()
    return RecoveryVerifiedOut(
        mode=cast("Literal['admin', 'code']", result.mode),
        request_id=result.request_id,
        status_token=result.status_token,
        dk_by_code=base64.b64encode(result.dk_by_code).decode() if result.dk_by_code else None,
        reset_token=result.reset_token,
    )


@router.get("/status", response_model=RecoveryStatusOut)
async def status(
    c: Context,
    request_id: uuid.UUID,
    token: Annotated[str, Query(min_length=8, max_length=128)],
) -> RecoveryStatusOut:
    found = await recovery.status(c, request_id, token)
    if found is None:
        raise HTTPException(404, "Not found")
    await c.db.commit()
    return RecoveryStatusOut(status=found)


@router.post("/reset", status_code=204)
@limiter.limit(AUTH_LIMIT)
async def reset(request: Request, body: RecoveryResetIn, c: Context) -> Response:
    """Recovery-code mode: the device opened dk_by_code and sets a new password."""
    try:
        await recovery.reset_with_code(
            c,
            body.reset_token,
            auth_key=body.auth_key,
            kdf_salt=base64.b64decode(body.kdf_salt),
            kdf_params=body.kdf_params.model_dump(),
            dk_by_password=base64.b64decode(body.dk_by_password),
        )
    except auth_service.AuthFailed:
        raise HTTPException(400, FAILED) from None
    except auth_service.BadKeyBlob as exc:
        raise HTTPException(422, str(exc)) from None
    await c.db.commit()
    return Response(status_code=204)
