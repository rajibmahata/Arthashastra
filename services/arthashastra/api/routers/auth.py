"""/auth: password and second factor, passkeys, refresh, logout, password reset."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from arthashastra.api.deps import Context, FreshPrincipal, current_principal, unauthorized
from arthashastra.api.schemas.auth import (
    LoginIn,
    PasskeyAuthIn,
    PasskeyOptionsOut,
    PasskeyRegisteredOut,
    PasskeyRegisterIn,
    PasswordResetIn,
    PendingOut,
    SecondFactorIn,
    TokenOut,
)
from arthashastra.security import auth_service, tokens
from arthashastra.security.passwords import PasswordPolicyError
from arthashastra.security.ratelimit import AUTH_LIMIT, limiter

router = APIRouter(prefix="/auth", tags=["auth"])

REFRESH_COOKIE = "arthashastra_refresh"
COOKIE_PATH = "/api/v1/auth"
SIGN_IN_FAILED = "Sign in failed. Check your details and try again."

RefreshCookie = Annotated[str | None, Cookie(alias=REFRESH_COOKIE)]


async def _failed(db: AsyncSession) -> HTTPException:
    # Keep the failed-attempt counter and audit rows, then answer with one fixed response.
    await db.commit()
    return unauthorized(SIGN_IN_FAILED)


def _set_refresh(response: Response, token: str) -> None:
    response.set_cookie(
        REFRESH_COOKIE,
        token,
        max_age=int(auth_service.REFRESH_TTL.total_seconds()),
        path=COOKIE_PATH,
        secure=True,
        httponly=True,
        samesite="strict",
    )


def _clear_refresh(response: Response) -> None:
    response.delete_cookie(
        REFRESH_COOKIE, path=COOKIE_PATH, secure=True, httponly=True, samesite="strict"
    )


def _token_out(response: Response, issued: auth_service.IssuedSession) -> TokenOut:
    _set_refresh(response, issued.refresh_token)
    response.headers["Cache-Control"] = "no-store"
    return TokenOut(
        access_token=issued.access_token,
        expires_in=issued.expires_in,
        recovery_codes_left=issued.recovery_codes_left,
    )


@router.post("/login", response_model=PendingOut)
@limiter.limit(AUTH_LIMIT)
async def login(request: Request, body: LoginIn, response: Response, c: Context) -> PendingOut:
    """Email and password. Returns a 5 minute token that only the second step accepts."""
    try:
        pending = await auth_service.login_password(c, body.email, body.password)
    except auth_service.AuthFailed:
        raise await _failed(c.db) from None
    await c.db.commit()
    response.headers["Cache-Control"] = "no-store"
    return PendingOut(
        pending_token=pending, expires_in=tokens.PENDING_TTL_S, methods=["totp", "recovery_code"]
    )


@router.post("/totp/verify", response_model=TokenOut)
@limiter.limit(AUTH_LIMIT)
async def totp_verify(
    request: Request, body: SecondFactorIn, response: Response, c: Context
) -> TokenOut:
    """Second step: a TOTP code (each step once) or a single-use recovery code."""
    try:
        issued = await auth_service.verify_second_factor(c, body.pending_token, body.code)
    except auth_service.AuthFailed:
        raise await _failed(c.db) from None
    await c.db.commit()
    return _token_out(response, issued)


@router.post(
    "/webauthn/register/options",
    response_model=PasskeyOptionsOut,
    dependencies=[Depends(current_principal)],
)
async def passkey_register_options(p: FreshPrincipal, c: Context) -> PasskeyOptionsOut:
    options, token = await auth_service.passkey_register_options(c, p.user)
    return PasskeyOptionsOut(options=options, challenge_token=token)


@router.post(
    "/webauthn/register/verify",
    response_model=PasskeyRegisteredOut,
    status_code=201,
    dependencies=[Depends(current_principal)],
)
async def passkey_register_verify(
    body: PasskeyRegisterIn, p: FreshPrincipal, c: Context
) -> PasskeyRegisteredOut:
    try:
        cred_id = await auth_service.passkey_register_verify(
            c, p.user, body.challenge_token, body.credential, body.name
        )
    except auth_service.PasskeyRejected:
        raise HTTPException(400, "Passkey could not be registered") from None
    await c.db.commit()
    return PasskeyRegisteredOut(id=cred_id)


@router.post("/webauthn/authenticate/options", response_model=PasskeyOptionsOut)
async def passkey_authenticate_options(c: Context) -> PasskeyOptionsOut:
    options, token = auth_service.passkey_auth_options(c)
    return PasskeyOptionsOut(options=options, challenge_token=token)


@router.post("/webauthn/authenticate/verify", response_model=TokenOut)
@limiter.limit(AUTH_LIMIT)
async def passkey_authenticate_verify(
    request: Request, body: PasskeyAuthIn, response: Response, c: Context
) -> TokenOut:
    """A passkey with user verification signs in on its own (two factors in one)."""
    try:
        issued = await auth_service.passkey_authenticate(c, body.challenge_token, body.credential)
    except auth_service.AuthFailed:
        raise await _failed(c.db) from None
    await c.db.commit()
    return _token_out(response, issued)


@router.post("/refresh", response_model=TokenOut)
async def refresh(response: Response, c: Context, token: RefreshCookie = None) -> TokenOut:
    """Rotate the refresh cookie. Reusing an old refresh token revokes the whole session."""
    if not token:
        raise unauthorized()
    try:
        issued = await auth_service.refresh(c, token)
    except auth_service.AuthFailed:
        raise await _failed(c.db) from None
    await c.db.commit()
    return _token_out(response, issued)


@router.post("/logout", status_code=204)
async def logout(c: Context, token: RefreshCookie = None) -> Response:
    await auth_service.logout(c, token)
    await c.db.commit()
    response = Response(status_code=204)
    _clear_refresh(response)
    return response


@router.post("/password/reset", status_code=204)
@limiter.limit(AUTH_LIMIT)
async def password_reset(request: Request, body: PasswordResetIn, c: Context) -> Response:
    """Reset with a recovery code (email codes arrive with SMTP in M7). Signs out everywhere."""
    try:
        await auth_service.reset_password(c, body.email, body.recovery_code, body.new_password)
    except PasswordPolicyError as exc:
        raise HTTPException(422, str(exc)) from None
    except auth_service.AuthFailed:
        raise await _failed(c.db) from None
    await c.db.commit()
    return Response(status_code=204)
