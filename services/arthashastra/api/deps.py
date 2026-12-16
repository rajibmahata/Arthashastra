"""Request dependencies: database session, server keys, signed-in principal, device."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from arthashastra.api.errors import ProblemError
from arthashastra.db.models import Device
from arthashastra.security import auth_service
from arthashastra.security.crypto import Keys

_bearer = HTTPBearer(auto_error=False)
_UNAUTHORIZED = {"WWW-Authenticate": "Bearer"}


async def db_session(request: Request) -> AsyncIterator[AsyncSession]:
    """A session per request. Routes commit explicitly before they respond."""
    factory: async_sessionmaker[AsyncSession] = request.app.state.session_factory
    async with factory() as session:
        yield session


def server_keys(request: Request) -> Keys:
    keys: Keys | None = request.app.state.keys
    if keys is None:
        raise HTTPException(503, "Server keys are not configured")
    return keys


def client_ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def unauthorized(detail: str = "Sign in required") -> HTTPException:
    return HTTPException(401, detail, headers=_UNAUTHORIZED)


DB = Annotated[AsyncSession, Depends(db_session)]
ServerKeys = Annotated[Keys, Depends(server_keys)]
BearerCreds = Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)]


def ctx(request: Request, db: DB, keys: ServerKeys) -> auth_service.Ctx:
    return auth_service.Ctx(
        db=db, keys=keys, settings=request.app.state.settings, ip=client_ip(request)
    )


Context = Annotated[auth_service.Ctx, Depends(ctx)]


async def current_principal(
    request: Request, db: DB, keys: ServerKeys, creds: BearerCreds
) -> auth_service.Principal:
    """Requires a full sign-in (password and second factor, or a passkey).

    Pending tokens, device tokens and tokens of revoked or expired sessions are refused.
    """
    if creds is None:
        raise unauthorized()
    principal = await auth_service.principal_from_access(db, keys, creds.credentials)
    if principal is None:
        raise unauthorized()
    if principal.user.must_change_password and not request.url.path.endswith(CHANGE_ALLOWED):
        raise ProblemError(
            403,
            PASSWORD_CHANGE_REQUIRED,
            "Choose a new password",
            "Choose a new password before you continue.",
        )
    return principal


PASSWORD_CHANGE_REQUIRED = "urn:arthashastra:problem:password-change-required"  # noqa: S105
# After a recovery the temporary password may do nothing but change itself or sign out.
CHANGE_ALLOWED = ("/keys/password", "/me", "/auth/logout")


CurrentPrincipal = Annotated[auth_service.Principal, Depends(current_principal)]

REAUTH_REQUIRED = "urn:arthashastra:problem:reauth-required"


async def fresh_principal(p: CurrentPrincipal) -> auth_service.Principal:
    """Like current_principal, but the sign-in must be recent (passkey enrol, device add).

    A refresh does not count: the age is taken from the session, which starts at sign-in.
    """
    if not auth_service.is_fresh(p.session):
        minutes = int(auth_service.FRESH_FOR.total_seconds() // 60)
        raise ProblemError(
            403,
            REAUTH_REQUIRED,
            "Sign in again",
            f"Sign in again to continue. This change needs a sign-in from the last {minutes} "
            "minutes.",
        )
    return p


FreshPrincipal = Annotated[auth_service.Principal, Depends(fresh_principal)]


async def device_principal(
    request: Request, db: DB, keys: ServerKeys, creds: BearerCreds
) -> Device:
    """For ingest routes only: accepts a device token, nothing else."""
    if creds is None:
        raise unauthorized()
    device = await auth_service.device_by_token(db, keys, creds.credentials)
    if device is None:
        raise unauthorized()
    request.state.device_id = device.id  # key of the per device rate limit
    return device


CurrentDevice = Annotated[Device, Depends(device_principal)]


async def admin_principal(p: CurrentPrincipal) -> auth_service.Principal:
    """Role admin. Every sign-in already includes the second factor."""
    if p.user.role != "admin" or p.user.status != "active":
        raise HTTPException(404, "Not found")  # the panel does not exist for others
    return p


AdminPrincipal = Annotated[auth_service.Principal, Depends(admin_principal)]
