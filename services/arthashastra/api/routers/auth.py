"""/auth: signup, prelogin, password (auth_key) and second factor, passkeys, refresh, logout."""

from __future__ import annotations

import base64
from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from arthashastra.api.deps import Context, FreshPrincipal, current_principal, unauthorized
from arthashastra.api.schemas.auth import (
    KdfParamsIn,
    LoginIn,
    PasskeyAuthIn,
    PasskeyOptionsOut,
    PasskeyRegisteredOut,
    PasskeyRegisterIn,
    PendingOut,
    PreloginIn,
    PreloginOut,
    SecondFactorIn,
    SignupIn,
    SignupOut,
    TokenOut,
)
from arthashastra.db.models import Session, User
from arthashastra.security import auth_service, tokens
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


def _set_refresh(response: Response, token: str, *, secure: bool = True) -> None:
    response.set_cookie(
        REFRESH_COOKIE,
        token,
        max_age=int(auth_service.REFRESH_TTL.total_seconds()),
        path=COOKIE_PATH,
        secure=secure,
        httponly=True,
        samesite="strict",
    )


def _clear_refresh(response: Response, *, secure: bool = True) -> None:
    response.delete_cookie(
        REFRESH_COOKIE, path=COOKIE_PATH, secure=secure, httponly=True, samesite="strict"
    )


async def _token_out(
    c: auth_service.Ctx, response: Response, issued: auth_service.IssuedSession
) -> TokenOut:
    _set_refresh(response, issued.refresh_token, secure=c.settings.cookie_secure)
    response.headers["Cache-Control"] = "no-store"
    session = await c.db.get_one(Session, issued.session_id)
    user = await c.db.get_one(User, session.user_id)
    blobs = await auth_service.wrapped_keys_for(
        c.db, user.id, "passkey" if session.auth_method == "passkey" else "password"
    )
    params = user.kdf_params
    return TokenOut(
        access_token=issued.access_token,
        expires_in=issued.expires_in,
        recovery_codes_left=issued.recovery_codes_left,
        role=user.role,
        recovery_mode=user.recovery_mode,
        must_change_password=user.must_change_password,
        kdf_salt=base64.b64encode(user.kdf_salt).decode() if user.kdf_salt else None,
        kdf_params=KdfParamsIn(**params) if params else None,
        wrapped_keys={k: base64.b64encode(v).decode() for k, v in blobs.items()},
    )


@router.post("/prelogin", response_model=PreloginOut)
@limiter.limit(AUTH_LIMIT)
async def prelogin(request: Request, body: PreloginIn, c: Context) -> PreloginOut:
    """Salt and KDF parameters. An unknown email gets a stable fake salt (AC-K6)."""
    try:
        user = await auth_service.find_user(c.db, c.keys, body.email)
        email = body.email
    except auth_service.InvalidEmail:
        user, email = None, "invalid@invalid.invalid"
    salt, params = auth_service.prelogin_params(c.keys, user, email)
    return PreloginOut(kdf_salt=base64.b64encode(salt).decode(), kdf_params=KdfParamsIn(**params))


@router.post("/signup", response_model=SignupOut, status_code=201)
@limiter.limit(AUTH_LIMIT)
async def signup(request: Request, body: SignupIn, response: Response, c: Context) -> SignupOut:
    """The device sends salt, parameters, auth_key and wrapped keys. Never the password or DK.
    The TOTP secret and recovery codes are shown once."""
    b = base64.b64decode
    try:
        created = await auth_service.create_user(
            c,
            email=body.email,
            auth_key=body.auth_key,
            kdf_salt=b(body.kdf_salt),
            kdf_params=body.kdf_params.model_dump(),
            dk_by_password=b(body.dk_by_password),
            dk_by_admin=b(body.dk_by_admin) if body.dk_by_admin else None,
            dk_by_code=b(body.dk_by_code) if body.dk_by_code else None,
            recovery_mode=body.recovery_mode,
        )
    except auth_service.SignupClosed:
        raise HTTPException(403, "Signup is closed") from None
    except auth_service.UserExists:
        raise HTTPException(409, "This email cannot be used") from None
    except (auth_service.InvalidEmail, auth_service.BadKeyBlob) as exc:
        raise HTTPException(422, str(exc)) from None
    await c.db.commit()
    response.headers["Cache-Control"] = "no-store"
    user = await c.db.get_one(User, created.user_id)
    return SignupOut(
        user_id=created.user_id,
        totp_secret=created.totp_secret,
        otpauth_uri=created.otpauth_uri,
        recovery_codes=created.recovery_codes,
        role=user.role,
    )


@router.post("/login", response_model=PendingOut)
@limiter.limit(AUTH_LIMIT)
async def login(request: Request, body: LoginIn, response: Response, c: Context) -> PendingOut:
    """Email and password. Returns a 5 minute token that only the second step accepts."""
    try:
        pending = await auth_service.login_password(c, body.email, body.auth_key)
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
    return await _token_out(c, response, issued)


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
    return await _token_out(c, response, issued)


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
    return await _token_out(c, response, issued)


@router.post("/logout", status_code=204)
async def logout(c: Context, token: RefreshCookie = None) -> Response:
    await auth_service.logout(c, token)
    await c.db.commit()
    response = Response(status_code=204)
    _clear_refresh(response, secure=c.settings.cookie_secure)
    return response
