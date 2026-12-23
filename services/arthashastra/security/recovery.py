"""Password change and recovery (docs/12 section 3). The server never opens a wrapped key.

- change_password: the device re-wraps the Data Key; the server stores the new auth hash and blob.
- recovery by admin: email code, admin approval, offline tool, new credentials uploaded (AC-K4).
- recovery by code ("Only I can recover"): email code, then the device opens ``dk_by_code`` with
  the 24 word code and sets a new password (AC-K5). The admin endpoints cannot help here.
"""

from __future__ import annotations

import secrets
import uuid
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

from sqlalchemy import delete, func, select, update

from arthashastra.db.models import (
    Device,
    EmailCode,
    RecoveryRequest,
    Session,
    User,
    WrappedKey,
)
from arthashastra.notify import email as mailer
from arthashastra.security import audit, auth_service, passwords, tokens
from arthashastra.security.auth_service import AuthFailed, Ctx, utcnow
from arthashastra.security.crypto import decrypt

CODE_TTL = timedelta(minutes=15)
CODES_PER_HOUR = 3
MAX_ATTEMPTS = 5
REQUEST_TTL = timedelta(days=7)
RESET_TTL_S = 15 * 60


class RecoveryError(Exception):
    """A request in the wrong state. The message is safe to show."""


@dataclass(frozen=True)
class Verified:
    mode: str
    request_id: uuid.UUID | None = None
    status_token: str | None = None
    dk_by_code: bytes | None = None
    reset_token: str | None = None


def _code_hash(ctx: Ctx, user: User, code: str) -> bytes:
    return ctx.keys.token_hash(f"{user.id}:{code.strip()}", purpose="email_codes.code")


def status_token(ctx: Ctx, request_id: uuid.UUID) -> str:
    return ctx.keys.token_hash(str(request_id), purpose="recovery.status").hex()


def _address(ctx: Ctx, user: User) -> str:
    return decrypt(auth_service.data_key(ctx.keys, user), user.email_enc, column="users.email_enc")


async def _send(ctx: Ctx, user: User, subject: str, body: str) -> None:
    await mailer.send_email(ctx.settings, _address(ctx, user), subject, body)


@dataclass(frozen=True)
class Mail:
    to: str
    subject: str
    body: str


async def request_code(ctx: Ctx, email: str) -> Mail | None:
    """Always looks the same from outside: no hint whether the email has an account. The caller
    sends the mail after it has answered, because waiting for the mail server would be a hint."""
    try:
        user = await auth_service.find_user(ctx.db, ctx.keys, email)
    except auth_service.InvalidEmail:
        return None
    if user is None or user.status != "active":
        return None
    recent = await ctx.db.scalar(
        select(func.count())
        .select_from(EmailCode)
        .where(EmailCode.user_id == user.id, EmailCode.created_at > utcnow() - timedelta(hours=1))
    )
    if (recent or 0) >= CODES_PER_HOUR:
        return None
    code = f"{secrets.randbelow(10**6):06d}"
    ctx.db.add(
        EmailCode(
            user_id=user.id,
            purpose="recovery",
            code_hash=_code_hash(ctx, user, code),
            expires_at=utcnow() + CODE_TTL,
        )
    )
    await audit.record(ctx.db, ctx.keys, action="recovery_code_sent", user_id=user.id, ip=ctx.ip)
    await ctx.db.flush()
    return Mail(
        _address(ctx, user),
        "Your Arthashastra recovery code",
        f"Your code is {code}. It works for 15 minutes. If you did not ask for it, ignore this "
        "email and your account stays as it is.",
    )


async def verify_code(ctx: Ctx, email: str, code: str) -> Verified:
    try:
        user = await auth_service.find_user(ctx.db, ctx.keys, email, lock=True)
    except auth_service.InvalidEmail:
        raise AuthFailed from None
    if user is None or user.status != "active":
        raise AuthFailed
    row = await ctx.db.scalar(
        select(EmailCode)
        .where(EmailCode.user_id == user.id, EmailCode.purpose == "recovery")
        .order_by(EmailCode.created_at.desc())
        .limit(1)
        .with_for_update()
    )
    if row is None or row.expires_at < utcnow() or row.attempts >= MAX_ATTEMPTS:
        raise AuthFailed
    if not secrets.compare_digest(_code_hash(ctx, user, code), row.code_hash):
        row.attempts += 1
        await audit.record(
            ctx.db, ctx.keys, action="recovery_code_failed", user_id=user.id, ip=ctx.ip
        )
        raise AuthFailed
    await ctx.db.execute(delete(EmailCode).where(EmailCode.user_id == user.id))
    if user.recovery_mode == "code":
        blob = await ctx.db.scalar(
            select(WrappedKey.blob).where(WrappedKey.user_id == user.id, WrappedKey.kind == "code")
        )
        if blob is None:
            raise AuthFailed
        await audit.record(
            ctx.db, ctx.keys, action="recovery_code_mode_verified", user_id=user.id, ip=ctx.ip
        )
        reset = tokens.issue(
            ctx.keys.jwt,
            kind="recovery_reset",
            sub=str(user.id),
            ttl_s=RESET_TTL_S,
            pwv=auth_service._password_version(user),
        )
        return Verified("code", dk_by_code=blob, reset_token=reset)
    request = await ctx.db.scalar(
        select(RecoveryRequest).where(
            RecoveryRequest.user_id == user.id, RecoveryRequest.status.in_(("pending", "approved"))
        )
    )
    if request is None:
        request = RecoveryRequest(
            user_id=user.id,
            status="pending",
            email_verified_at=utcnow(),
            expires_at=utcnow() + REQUEST_TTL,
        )
        ctx.db.add(request)
        await ctx.db.flush()
    await audit.record(
        ctx.db,
        ctx.keys,
        action="recovery_requested",
        user_id=user.id,
        ip=ctx.ip,
        entity="recovery_requests",
        entity_id=request.id,
    )
    return Verified("admin", request_id=request.id, status_token=status_token(ctx, request.id))


async def status(ctx: Ctx, request_id: uuid.UUID, token: str) -> str | None:
    if not secrets.compare_digest(token, status_token(ctx, request_id)):
        return None
    request = await ctx.db.get(RecoveryRequest, request_id)
    if request is None:
        return None
    if request.status in ("pending", "approved") and request.expires_at < utcnow():
        request.status = "expired"
    return request.status


async def set_credentials(
    ctx: Ctx,
    user: User,
    *,
    auth_key: str,
    kdf_salt: bytes,
    kdf_params: dict[str, int],
    dk_by_password: bytes,
    must_change: bool,
) -> None:
    user.password_hash = await passwords.hash_password_async(auth_key)
    user.kdf_salt = kdf_salt
    user.kdf_params = kdf_params
    user.must_change_password = must_change
    auth_service._clear_failures(user, full_sign_in=False)
    auth_service.check_blob(dk_by_password)
    row = await ctx.db.scalar(
        select(WrappedKey)
        .where(WrappedKey.user_id == user.id, WrappedKey.kind == "password")
        .with_for_update()
    )
    if row is None:
        ctx.db.add(WrappedKey(user_id=user.id, kind="password", blob=dk_by_password))
    else:
        row.blob = dk_by_password
        row.version += 1


async def change_password(
    ctx: Ctx,
    user: User,
    *,
    current_auth_key: str,
    auth_key: str,
    kdf_salt: bytes,
    kdf_params: dict[str, int],
    dk_by_password: bytes,
) -> None:
    """Data is not re-encrypted: only the wrapper of the Data Key changes (AC-K3)."""
    await auth_service.confirm_auth_key(ctx, user, current_auth_key, "password_change")
    await set_credentials(
        ctx,
        user,
        auth_key=auth_key,
        kdf_salt=kdf_salt,
        kdf_params=kdf_params,
        dk_by_password=dk_by_password,
        must_change=False,
    )
    await audit.record(ctx.db, ctx.keys, action="password_changed", user_id=user.id, ip=ctx.ip)


async def reset_with_code(
    ctx: Ctx,
    reset_token: str,
    *,
    auth_key: str,
    kdf_salt: bytes,
    kdf_params: dict[str, int],
    dk_by_password: bytes,
) -> None:
    try:
        claims = tokens.decode(ctx.keys.jwt, reset_token, kind="recovery_reset")
        user = await ctx.db.get(User, uuid.UUID(claims["sub"]), with_for_update=True)
    except (tokens.TokenError, ValueError):
        raise AuthFailed from None
    if user is None or user.recovery_mode != "code":
        raise AuthFailed
    if claims.get("pwv") != auth_service._password_version(user):
        raise AuthFailed  # used once already
    await set_credentials(
        ctx,
        user,
        auth_key=auth_key,
        kdf_salt=kdf_salt,
        kdf_params=kdf_params,
        dk_by_password=dk_by_password,
        must_change=False,
    )
    await auth_service._revoke_all_sessions(ctx.db, user.id, "password_reset")
    await auth_service.drop_passkeys(ctx.db, user.id)
    await audit.record(
        ctx.db,
        ctx.keys,
        action="password_reset",
        user_id=user.id,
        ip=ctx.ip,
        detail={"via": "code"},
    )
    await _send(
        ctx,
        user,
        "Your Arthashastra password was reset",
        "Your password was reset with your recovery code. "
        "If this was not you, contact the admin now.",
    )


# ---------------------------------------------------------------- admin


async def list_requests(ctx: Ctx) -> list[tuple[RecoveryRequest, str]]:
    rows = await ctx.db.execute(
        select(RecoveryRequest).order_by(RecoveryRequest.created_at.desc()).limit(200)
    )
    out = []
    for request in rows.scalars():
        user = await ctx.db.get(User, request.user_id)
        masked = auth_service.masked_email(ctx.keys, user) if user else "deleted"
        out.append((request, masked))
    return out


async def _open_request(ctx: Ctx, request_id: uuid.UUID, *states: str) -> RecoveryRequest:
    request = await ctx.db.get(RecoveryRequest, request_id, with_for_update=True)
    if request is None or request.status not in states:
        raise RecoveryError("This request is not in a state that allows this step")
    if request.expires_at < utcnow():
        request.status = "expired"
        raise RecoveryError("This request has expired")
    return request


async def approve(ctx: Ctx, admin: User, request_id: uuid.UUID) -> None:
    request = await _open_request(ctx, request_id, "pending")
    request.status = "approved"
    request.approved_by = admin.id
    await audit.record(
        ctx.db,
        ctx.keys,
        action="recovery_approved",
        user_id=request.user_id,
        actor="admin",
        detail={"admin_id": str(admin.id)},
        ip=ctx.ip,
        entity="recovery_requests",
        entity_id=request.id,
    )
    user = await ctx.db.get(User, request.user_id)
    if user is not None:
        await _send(
            ctx,
            user,
            "Your recovery was approved",
            "The admin approved your recovery. You will get a temporary password from the "
            "admin. Sign in with it and choose a new password.",
        )


async def blob(ctx: Ctx, admin: User, request_id: uuid.UUID) -> bytes:
    request = await _open_request(ctx, request_id, "approved")
    found = await ctx.db.scalar(
        select(WrappedKey.blob).where(
            WrappedKey.user_id == request.user_id, WrappedKey.kind == "admin"
        )
    )
    if found is None:
        raise RecoveryError("This user has no admin recovery key")
    await audit.record(
        ctx.db,
        ctx.keys,
        action="recovery_blob_downloaded",
        user_id=request.user_id,
        actor="admin",
        detail={"admin_id": str(admin.id)},
        ip=ctx.ip,
        entity="recovery_requests",
        entity_id=request.id,
    )
    return found


async def complete(
    ctx: Ctx,
    admin: User,
    request_id: uuid.UUID,
    *,
    auth_key: str,
    kdf_salt: bytes,
    kdf_params: dict[str, int],
    dk_by_password: bytes,
) -> None:
    request = await _open_request(ctx, request_id, "approved")
    user = await ctx.db.get(User, request.user_id, with_for_update=True)
    if user is None:
        raise RecoveryError("The user no longer exists")
    await set_credentials(
        ctx,
        user,
        auth_key=auth_key,
        kdf_salt=kdf_salt,
        kdf_params=kdf_params,
        dk_by_password=dk_by_password,
        must_change=True,
    )
    request.status = "done"
    request.done_at = utcnow()
    await auth_service._revoke_all_sessions(ctx.db, user.id, "password_reset")
    await auth_service.drop_passkeys(ctx.db, user.id)
    await audit.record(
        ctx.db,
        ctx.keys,
        action="recovery_completed",
        user_id=user.id,
        actor="admin",
        detail={"admin_id": str(admin.id)},
        ip=ctx.ip,
        entity="recovery_requests",
        entity_id=request.id,
    )
    await _send(
        ctx,
        user,
        "Your Arthashastra recovery is done",
        "Your recovery is complete. Sign in with the temporary password from the admin, "
        "then choose a new password.",
    )


async def reject(ctx: Ctx, admin: User, request_id: uuid.UUID) -> None:
    request = await _open_request(ctx, request_id, "pending", "approved")
    request.status = "rejected"
    await audit.record(
        ctx.db,
        ctx.keys,
        action="recovery_rejected",
        user_id=request.user_id,
        actor="admin",
        detail={"admin_id": str(admin.id)},
        ip=ctx.ip,
        entity="recovery_requests",
        entity_id=request.id,
    )


async def list_users(ctx: Ctx) -> list[dict[str, Any]]:
    users = (
        (await ctx.db.execute(select(User).order_by(User.created_at).limit(500))).scalars().all()
    )
    out = []
    for u in users:
        devices = await ctx.db.scalar(
            select(func.count())
            .select_from(Device)
            .where(Device.user_id == u.id, Device.revoked_at.is_(None))
        )
        out.append(
            {
                "id": u.id,
                "email": auth_service.masked_email(ctx.keys, u),
                "role": u.role,
                "status": u.status,
                "recovery_mode": u.recovery_mode,
                "devices": int(devices or 0),
                "created_at": u.created_at,
            }
        )
    return out


async def delete_account(ctx: Ctx, user: User) -> None:
    """DELETE /me: account, wrapped keys, devices and sync records (AC16.2). Audit rows stay."""
    await audit.record(ctx.db, ctx.keys, action="account_deleted", user_id=user.id, ip=ctx.ip)
    await ctx.db.execute(
        update(Session).where(Session.user_id == user.id).values(revoked_at=utcnow())
    )
    await ctx.db.delete(user)
    await ctx.db.flush()
