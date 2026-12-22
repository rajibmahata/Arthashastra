"""Auth service: users, password and second factor, passkeys, sessions, devices.

Rules (plan M1):
- Password sign-in always needs TOTP or a recovery code; a passkey with user verification
  signs in alone (D3).
- Unknown email, wrong password and locked account give the same response and the same
  argon2 work.
- A TOTP step is accepted once. Recovery codes are single use and stored as HMAC only.
- Refresh tokens rotate; presenting the previous one revokes the whole session.
- Failed password or second-factor attempts lock the account for a while (D5).
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import delete, func, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from uuid_utils.compat import uuid7

from arthashastra.config import Settings
from arthashastra.db.models import (
    Device,
    RecoveryCode,
    Session,
    User,
    WebauthnCredential,
    WrappedKey,
)
from arthashastra.security import audit, passkeys, passwords, tokens, totp
from arthashastra.security.crypto import Keys, decrypt, encrypt, generate_data_key
from arthashastra.security.masking import mask_email

MAX_FAILED = 5
LOCK_FOR = timedelta(minutes=15)  # first lockout; doubles on each further one
LOCK_MAX = timedelta(hours=24)
# Passkey enrol and device add need a sign-in from the last few minutes. A refresh does not
# make a session fresh again (sessions.created_at is the sign-in time).
FRESH_FOR = timedelta(minutes=5)
REFRESH_TTL = timedelta(days=30)
EMAIL_MAX = 254
MAX_DEVICES = 50  # not revoked; far above real use, it only stops one account filling the table


def epoch() -> float:
    """Current time for TOTP checks (tests replace it to move between 30 s steps)."""
    return time.time()


def utcnow() -> datetime:
    return datetime.now(UTC)


class AuthFailed(Exception):
    """Generic failure. Callers answer with one fixed response, whatever the reason."""


class UserExists(Exception):
    pass


class UserNotFound(Exception):
    pass


class InvalidEmail(ValueError):
    pass


class PasskeyRejected(Exception):
    pass


class TooManyDevices(Exception):
    pass


@dataclass(frozen=True)
class Ctx:
    db: AsyncSession
    keys: Keys
    settings: Settings
    ip: str | None


@dataclass(frozen=True)
class CreatedUser:
    user_id: uuid.UUID
    totp_secret: str
    otpauth_uri: str
    recovery_codes: list[str]


@dataclass(frozen=True)
class IssuedSession:
    session_id: uuid.UUID
    access_token: str
    refresh_token: str
    expires_in: int
    recovery_codes_left: int | None = None


@dataclass(frozen=True)
class Principal:
    user: User
    session: Session


# ---------------------------------------------------------------- helpers


def normalise_email(email: str) -> str:
    value = email.strip().lower()
    local, sep, domain = value.partition("@")
    if not (sep and local and "." in domain) or len(value) > EMAIL_MAX or " " in value:
        raise InvalidEmail("Enter a valid email address")
    return value


def email_hmac(keys: Keys, email: str) -> bytes:
    return keys.search_key(email, purpose="users.email")


def data_key(keys: Keys, user: User) -> bytes:
    return keys.unwrap(user.wrapped_data_key, version=user.key_version, user_id=user.id)


def _recovery_hash(keys: Keys, code: str) -> bytes:
    return keys.token_hash(totp.normalise_recovery_code(code), purpose="recovery_codes.code")


def _refresh_hash(keys: Keys, token: str) -> bytes:
    return keys.token_hash(token, purpose="sessions.refresh")


def _device_hash(keys: Keys, token: str) -> bytes:
    return keys.token_hash(token, purpose="devices.token")


def _password_version(user: User) -> str:
    # Changes whenever the password hash changes (new salt), so pending tokens issued before
    # a reset stop working. Reveals nothing about the password.
    return hashlib.sha256(user.password_hash.encode()).hexdigest()[:16]


def _is_locked(user: User) -> bool:
    return user.locked_until is not None and user.locked_until > utcnow()


def _b64url(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _unb64url(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


async def find_user(db: AsyncSession, keys: Keys, email: str, *, lock: bool = False) -> User | None:
    try:
        value = normalise_email(email)
    except InvalidEmail:
        return None
    stmt = select(User).where(User.email_hmac == email_hmac(keys, value))
    if lock:
        stmt = stmt.with_for_update()
    return (await db.execute(stmt)).scalar_one_or_none()


def lock_duration(lockout_count: int) -> timedelta:
    """15 minutes for the first lockout, doubling each time, at most 24 hours."""
    duration: timedelta = LOCK_FOR * (2 ** min(lockout_count, 10))
    return min(duration, LOCK_MAX)


def is_fresh(session: Session) -> bool:
    return utcnow() - session.created_at <= FRESH_FOR


async def _register_failure(ctx: Ctx, user: User, reason: str) -> None:
    """Count a failure. Callers hold the users row lock, so concurrent failures all count."""
    user.failed_logins += 1
    action = "second_factor_failed" if reason == "second_factor" else "login_failed"
    await audit.record(
        ctx.db, ctx.keys, action=action, user_id=user.id, ip=ctx.ip, detail={"reason": reason}
    )
    if user.failed_logins >= MAX_FAILED:
        duration = lock_duration(user.lockout_count)
        user.failed_logins = 0
        user.lockout_count += 1
        user.locked_until = utcnow() + duration
        await audit.record(
            ctx.db,
            ctx.keys,
            action="lockout",
            user_id=user.id,
            ip=ctx.ip,
            detail={"minutes": int(duration.total_seconds() // 60), "count": user.lockout_count},
        )


def _clear_failures(user: User, *, full_sign_in: bool) -> None:
    """Unlock. Only a full sign-in (both factors, or a passkey) resets the escalation."""
    user.failed_logins = 0
    user.locked_until = None
    if full_sign_in:
        user.lockout_count = 0


async def _use_recovery_code(ctx: Ctx, user: User, code: str) -> bool:
    row = (
        await ctx.db.execute(
            select(RecoveryCode)
            .where(
                RecoveryCode.user_id == user.id,
                RecoveryCode.code_hash == _recovery_hash(ctx.keys, code),
                RecoveryCode.used_at.is_(None),
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if row is None:
        return False
    row.used_at = utcnow()
    await audit.record(
        ctx.db,
        ctx.keys,
        action="recovery_code_used",
        user_id=user.id,
        ip=ctx.ip,
        entity="recovery_codes",
        entity_id=row.id,
    )
    return True


async def recovery_codes_left(db: AsyncSession, user_id: uuid.UUID) -> int:
    n = await db.scalar(
        select(func.count())
        .select_from(RecoveryCode)
        .where(RecoveryCode.user_id == user_id, RecoveryCode.used_at.is_(None))
    )
    return int(n or 0)


# ---------------------------------------------------------------- users (CLI)


class SignupClosed(Exception):
    """A second account while signup is closed (phase 1 has one user)."""


class BadKeyBlob(ValueError):
    """A wrapped key that cannot be a blob this app wrote."""


KEY_BLOB_MIN = 1 + 24 + 16  # version, nonce, tag
KEY_BLOB_MAX = 512
SEALED_MIN = 1 + 48 + 32  # version, ephemeral key, tag, 32 byte key


def check_blob(blob: bytes, *, sealed: bool = False) -> bytes:
    """Only the shape is checked: the server cannot open these (docs/12)."""
    low = SEALED_MIN if sealed else KEY_BLOB_MIN
    if not low <= len(blob) <= KEY_BLOB_MAX or blob[0] != 1:
        raise BadKeyBlob("not a key blob")
    return blob


async def user_count(db: AsyncSession) -> int:
    return int(await db.scalar(select(func.count()).select_from(User)) or 0)


async def _admin_exists(db: AsyncSession) -> bool:
    return bool(await db.scalar(select(func.count()).select_from(User).where(User.role == "admin")))


async def _gets_admin(ctx: Ctx, email: str, *, first: bool) -> bool:
    """Signup does not prove that the email belongs to the person, so it can only ever make the
    very first admin. Any other admin is made on the server (cli make-admin)."""
    if await _admin_exists(ctx.db):
        return False
    listed = ctx.settings.admin_email_list
    return email in listed if listed else first


async def create_user(
    ctx: Ctx,
    *,
    email: str,
    auth_key: str,
    kdf_salt: bytes,
    kdf_params: dict[str, int],
    dk_by_password: bytes,
    dk_by_admin: bytes | None,
    dk_by_code: bytes | None,
    recovery_mode: str,
) -> CreatedUser:
    """Account of the local-first design. ``auth_key`` is derived on the device; the password
    and the Data Key never arrive here, and the server cannot open the wrapped keys."""
    db, keys = ctx.db, ctx.keys
    value = normalise_email(email)
    if not ctx.settings.allow_signup and await user_count(db) > 0:
        raise SignupClosed  # checked again under the lock; here it saves the argon2 work
    if await find_user(db, keys, value) is not None:
        raise UserExists("A user with this email already exists")
    admin_blob = check_blob(dk_by_admin, sealed=True) if dk_by_admin else None
    code_blob = check_blob(dk_by_code) if dk_by_code else None
    if (recovery_mode == "admin") != (admin_blob is not None) or (recovery_mode == "code") != (
        code_blob is not None
    ):
        raise BadKeyBlob("recovery mode and key blobs do not match")
    check_blob(dk_by_password)
    password_hash = await passwords.hash_password_async(auth_key)
    # One signup at a time from here, so two at once cannot both be the first account.
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended('signup', 0))"))
    first = await user_count(db) == 0
    if not first and not ctx.settings.allow_signup:
        raise SignupClosed
    if await find_user(db, keys, value) is not None:
        raise UserExists("A user with this email already exists")
    uid = uuid7()
    dk = generate_data_key()  # server-side key for account fields only (email, TOTP, names)
    secret = totp.new_secret()
    admin = await _gets_admin(ctx, value, first=first)
    user = User(
        id=uid,
        email_enc=encrypt(dk, value, column="users.email_enc"),
        email_hmac=email_hmac(keys, value),
        password_hash=password_hash,
        kdf_salt=kdf_salt,
        kdf_params=kdf_params,
        recovery_mode=recovery_mode,
        role="admin" if admin else "user",
        totp_secret_enc=encrypt(dk, secret, column="users.totp_secret_enc"),
        wrapped_data_key=keys.wrap(dk, user_id=uid),
        key_version=keys.master_version,
        failed_logins=0,
        lockout_count=0,
    )
    db.add(user)
    await db.flush()
    db.add(WrappedKey(user_id=uid, kind="password", blob=dk_by_password))
    if admin_blob:
        db.add(WrappedKey(user_id=uid, kind="admin", blob=admin_blob))
    if code_blob:
        db.add(WrappedKey(user_id=uid, kind="code", blob=code_blob))
    codes = totp.new_recovery_codes()
    db.add_all(RecoveryCode(user_id=uid, code_hash=_recovery_hash(keys, c)) for c in codes)
    await audit.record(
        db,
        keys,
        action="user_created",
        user_id=uid,
        ip=ctx.ip,
        entity="users",
        entity_id=uid,
        detail={"recovery_mode": recovery_mode, "role": user.role},
    )
    await db.flush()
    return CreatedUser(uid, secret, totp.provisioning_uri(secret, value), codes)


def prelogin_params(keys: Keys, user: User | None, email: str) -> tuple[bytes, dict[str, int]]:
    """Salt and KDF parameters. An unknown email gets a stable fake salt, so the answer does not
    tell whether the account exists."""
    if user is not None and user.kdf_salt is not None and user.kdf_params is not None:
        return user.kdf_salt, {k: int(v) for k, v in user.kdf_params.items()}
    fake = keys.search_key(normalise_email(email), purpose="prelogin.salt")[:16]
    return fake, dict(DEFAULT_KDF)


DEFAULT_KDF = {"opslimit": 3, "memlimit": 64 * 1024 * 1024}


async def wrapped_keys_for(db: AsyncSession, user_id: uuid.UUID, method: str) -> dict[str, bytes]:
    """What a device needs to unlock after sign-in. A passkey sign-in gets the passkey blobs
    only (they need the PRF output); a password sign-in gets the password blob."""
    wanted = "passkey:" if method == "passkey" else "password"
    rows = await db.execute(
        select(WrappedKey.kind, WrappedKey.blob).where(WrappedKey.user_id == user_id)
    )
    return {k: b for k, b in rows if k.startswith(wanted)}


async def confirm_auth_key(ctx: Ctx, user: User, auth_key: str, reason: str) -> None:
    """Ask for the password again inside a session. A wrong one counts towards the same lockout
    as sign in, so a stolen access token cannot be used to guess it. Callers hold the users row
    lock and commit when this raises."""
    if _is_locked(user):
        await audit.record(
            ctx.db, ctx.keys, action="login_refused_locked", user_id=user.id, ip=ctx.ip
        )
        raise AuthFailed
    if not await passwords.verify_password_async(user.password_hash, auth_key):
        await _register_failure(ctx, user, reason)
        raise AuthFailed


async def drop_passkeys(db: AsyncSession, user_id: uuid.UUID) -> None:
    """After a recovery: a passkey someone else added must not keep opening the account."""
    await db.execute(delete(WebauthnCredential).where(WebauthnCredential.user_id == user_id))
    await db.execute(
        delete(WrappedKey).where(
            WrappedKey.user_id == user_id, WrappedKey.kind.startswith("passkey:")
        )
    )


async def _revoke_all_sessions(db: AsyncSession, user_id: uuid.UUID, reason: str) -> None:
    await db.execute(
        update(Session)
        .where(Session.user_id == user_id, Session.revoked_at.is_(None))
        .values(revoked_at=utcnow(), revoked_reason=reason)
    )


# ---------------------------------------------------------------- sign in


async def login_password(ctx: Ctx, email: str, password: str) -> str:
    """Check email and password. Returns a 5 minute pending token for the second step.

    argon2 runs in a worker thread without the users row lock or a database connection, so
    queued logins cannot drain the pool. The row is then locked and re-read, so lock state and
    failure counting are decided on current data; if the password changed meanwhile, the
    attempt fails.
    """
    found = await find_user(ctx.db, ctx.keys, email)
    # Read before the rollback, which returns the connection and expires the ORM object.
    credentials = None if found is None else (found.id, found.password_hash)
    await ctx.db.rollback()
    if credentials is None:
        await passwords.verify_dummy_async(password)
        await audit.record(
            ctx.db,
            ctx.keys,
            action="login_failed",
            user_id=None,
            ip=ctx.ip,
            detail={"reason": "unknown_email"},
        )
        raise AuthFailed
    user_id, checked_hash = credentials
    ok = await passwords.verify_password_async(checked_hash, password)
    rehashed = (
        await passwords.hash_password_async(password)
        if ok and passwords.needs_rehash(checked_hash)
        else None
    )
    user = await ctx.db.get(User, user_id, with_for_update=True, populate_existing=True)
    if user is None:
        raise AuthFailed
    if _is_locked(user):
        await audit.record(
            ctx.db, ctx.keys, action="login_refused_locked", user_id=user.id, ip=ctx.ip
        )
        raise AuthFailed
    if not ok:
        await _register_failure(ctx, user, "wrong_password")
        raise AuthFailed
    if not hmac.compare_digest(user.password_hash, checked_hash):
        raise AuthFailed  # password changed while this attempt was being checked
    if rehashed is not None:
        user.password_hash = rehashed
    await audit.record(ctx.db, ctx.keys, action="login_password_ok", user_id=user.id, ip=ctx.ip)
    return tokens.issue(
        ctx.keys.jwt,
        kind="pending",
        sub=str(user.id),
        ttl_s=tokens.PENDING_TTL_S,
        pwv=_password_version(user),
    )


async def verify_second_factor(ctx: Ctx, pending_token: str, code: str) -> IssuedSession:
    try:
        claims = tokens.decode(ctx.keys.jwt, pending_token, kind="pending")
        uid = uuid.UUID(claims["sub"])
    except (tokens.TokenError, ValueError):
        raise AuthFailed from None
    user = await ctx.db.get(User, uid, with_for_update=True)
    if user is None or not hmac.compare_digest(str(claims.get("pwv", "")), _password_version(user)):
        raise AuthFailed
    if _is_locked(user):
        await audit.record(
            ctx.db, ctx.keys, action="login_refused_locked", user_id=user.id, ip=ctx.ip
        )
        raise AuthFailed
    method: str | None = None
    if totp.is_totp_code(code):
        secret = decrypt(
            data_key(ctx.keys, user), user.totp_secret_enc, column="users.totp_secret_enc"
        )
        step = totp.match_step(secret, code, now=epoch(), last_step=user.totp_last_step)
        if step is not None:
            user.totp_last_step = step
            method = "password_totp"
    elif await _use_recovery_code(ctx, user, code):
        method = "password_recovery"
    elif await _is_review_code(ctx, user, code):
        method = "password_review"
    if method is None:
        await _register_failure(ctx, user, "second_factor")
        raise AuthFailed
    _clear_failures(user, full_sign_in=True)
    issued = await _start_session(ctx, user, method)
    left = await recovery_codes_left(ctx.db, user.id) if method == "password_recovery" else None
    return IssuedSession(
        issued.session_id, issued.access_token, issued.refresh_token, issued.expires_in, left
    )


async def _is_review_code(ctx: Ctx, user: User, code: str) -> bool:
    """The fixed second step of the one Play review account (config: review_email, review_code)."""
    expected = ctx.settings.review_code
    if expected is None or not ctx.settings.review_email or user.role == "admin":
        return False
    if not hmac.compare_digest(code.encode(), expected.get_secret_value().encode()):
        return False
    reviewer = await find_user(ctx.db, ctx.keys, ctx.settings.review_email)
    return reviewer is not None and reviewer.id == user.id


async def _start_session(ctx: Ctx, user: User, method: str) -> IssuedSession:
    if user.status != "active":
        raise AuthFailed
    sid = uuid7()
    refresh = f"{sid}.{secrets.token_urlsafe(32)}"
    ctx.db.add(
        Session(
            id=sid,
            user_id=user.id,
            refresh_hash=_refresh_hash(ctx.keys, refresh),
            auth_method=method,
            expires_at=utcnow() + REFRESH_TTL,
        )
    )
    await audit.record(
        ctx.db,
        ctx.keys,
        action="login",
        user_id=user.id,
        ip=ctx.ip,
        entity="sessions",
        entity_id=sid,
        detail={"method": method},
    )
    await ctx.db.flush()
    return IssuedSession(sid, _access_token(ctx.keys, user.id, sid), refresh, tokens.ACCESS_TTL_S)


def _access_token(keys: Keys, user_id: uuid.UUID, session_id: uuid.UUID) -> str:
    return tokens.issue(
        keys.jwt, kind="access", sub=str(user_id), ttl_s=tokens.ACCESS_TTL_S, sid=str(session_id)
    )


async def _session_for_refresh(ctx: Ctx, refresh_token: str) -> Session | None:
    sid_raw, sep, rest = refresh_token.partition(".")
    if not (sep and rest):
        return None
    try:
        sid = uuid.UUID(sid_raw)
    except ValueError:
        return None
    return await ctx.db.get(Session, sid, with_for_update=True)


def _active(session: Session) -> bool:
    return session.revoked_at is None and session.expires_at > utcnow()


async def refresh(ctx: Ctx, refresh_token: str) -> IssuedSession:
    session = await _session_for_refresh(ctx, refresh_token)
    if session is None or not _active(session):
        raise AuthFailed
    user = await ctx.db.get(User, session.user_id)
    if user is None or user.status != "active":
        raise AuthFailed
    presented = _refresh_hash(ctx.keys, refresh_token)
    if hmac.compare_digest(presented, session.refresh_hash):
        new_refresh = f"{session.id}.{secrets.token_urlsafe(32)}"
        session.prev_refresh_hash = session.refresh_hash
        session.refresh_hash = _refresh_hash(ctx.keys, new_refresh)
        session.last_used_at = utcnow()
        await ctx.db.flush()
        return IssuedSession(
            session.id,
            _access_token(ctx.keys, session.user_id, session.id),
            new_refresh,
            tokens.ACCESS_TTL_S,
        )
    if session.prev_refresh_hash is not None and hmac.compare_digest(
        presented, session.prev_refresh_hash
    ):
        # An already rotated token came back: someone else holds a copy. Kill the session.
        session.revoked_at = utcnow()
        session.revoked_reason = "refresh_reuse"
        await audit.record(
            ctx.db,
            ctx.keys,
            action="refresh_reuse",
            user_id=session.user_id,
            ip=ctx.ip,
            entity="sessions",
            entity_id=session.id,
        )
    raise AuthFailed


async def logout(ctx: Ctx, refresh_token: str | None) -> None:
    if not refresh_token:
        return
    session = await _session_for_refresh(ctx, refresh_token)
    if session is None or not _active(session):
        return
    if hmac.compare_digest(_refresh_hash(ctx.keys, refresh_token), session.refresh_hash):
        session.revoked_at = utcnow()
        session.revoked_reason = "logout"
        await audit.record(
            ctx.db,
            ctx.keys,
            action="logout",
            user_id=session.user_id,
            ip=ctx.ip,
            entity="sessions",
            entity_id=session.id,
        )


# ---------------------------------------------------------------- access tokens


async def principal_from_access(db: AsyncSession, keys: Keys, token: str) -> Principal | None:
    try:
        claims = tokens.decode(keys.jwt, token, kind="access")
        uid = uuid.UUID(claims["sub"])
        sid = uuid.UUID(str(claims.get("sid", "")))
    except (tokens.TokenError, ValueError):
        return None
    session = await db.get(Session, sid)
    if session is None or session.user_id != uid or not _active(session):
        return None
    user = await db.get(User, uid)
    if user is None or user.status != "active":
        return None
    return Principal(user, session)


async def list_sessions(db: AsyncSession, user_id: uuid.UUID) -> list[Session]:
    rows = await db.execute(
        select(Session)
        .where(
            Session.user_id == user_id, Session.revoked_at.is_(None), Session.expires_at > utcnow()
        )
        .order_by(Session.created_at)
    )
    return list(rows.scalars())


async def revoke_session(ctx: Ctx, user_id: uuid.UUID, session_id: uuid.UUID) -> bool:
    session = await ctx.db.get(Session, session_id, with_for_update=True)
    if session is None or session.user_id != user_id or session.revoked_at is not None:
        return False
    session.revoked_at = utcnow()
    session.revoked_reason = "revoked"
    await audit.record(
        ctx.db,
        ctx.keys,
        action="session_revoked",
        user_id=user_id,
        ip=ctx.ip,
        entity="sessions",
        entity_id=session_id,
    )
    return True


async def passkey_count(db: AsyncSession, user_id: uuid.UUID) -> int:
    n = await db.scalar(
        select(func.count())
        .select_from(WebauthnCredential)
        .where(WebauthnCredential.user_id == user_id)
    )
    return int(n or 0)


def masked_email(keys: Keys, user: User) -> str:
    return mask_email(decrypt(data_key(keys, user), user.email_enc, column="users.email_enc"))


# ---------------------------------------------------------------- passkeys


async def passkey_register_options(ctx: Ctx, user: User) -> tuple[dict[str, Any], str]:
    existing = await ctx.db.execute(
        select(WebauthnCredential.credential_id).where(WebauthnCredential.user_id == user.id)
    )
    email = decrypt(data_key(ctx.keys, user), user.email_enc, column="users.email_enc")
    options, challenge = passkeys.registration_options(
        rp_id=ctx.settings.rp_id,
        rp_name=ctx.settings.rp_name,
        user_id=user.id.bytes,
        user_name=email,
        exclude=list(existing.scalars()),
    )
    token = tokens.issue(
        ctx.keys.jwt,
        kind="wa_reg",
        sub=str(user.id),
        ttl_s=tokens.CHALLENGE_TTL_S,
        chal=_b64url(challenge),
    )
    return options, token


async def passkey_register_verify(
    ctx: Ctx, user: User, challenge_token: str, credential: dict[str, Any], name: str | None
) -> uuid.UUID:
    try:
        claims = tokens.decode(ctx.keys.jwt, challenge_token, kind="wa_reg")
    except tokens.TokenError:
        raise PasskeyRejected from None
    if claims["sub"] != str(user.id):
        raise PasskeyRejected
    try:
        reg = passkeys.verify_registration(
            credential,
            challenge=_unb64url(str(claims.get("chal", ""))),
            rp_id=ctx.settings.rp_id,
            origin=ctx.settings.rp_origin,
        )
    except passkeys.PasskeyError:
        raise PasskeyRejected from None
    cred = WebauthnCredential(
        id=uuid7(),
        user_id=user.id,
        credential_id=reg.credential_id,
        public_key=reg.public_key,
        sign_count=reg.sign_count,
        name_enc=(
            encrypt(data_key(ctx.keys, user), name, column="webauthn_credentials.name_enc")
            if name
            else None
        ),
    )
    # The unique index on credential_id decides, also when two enrolments race.
    try:
        async with ctx.db.begin_nested():
            ctx.db.add(cred)
            await ctx.db.flush()
    except IntegrityError:
        raise PasskeyRejected from None
    await audit.record(
        ctx.db,
        ctx.keys,
        action="passkey_added",
        user_id=user.id,
        ip=ctx.ip,
        entity="webauthn_credentials",
        entity_id=cred.id,
    )
    await ctx.db.flush()
    return cred.id


def passkey_auth_options(ctx: Ctx) -> tuple[dict[str, Any], str]:
    options, challenge = passkeys.authentication_options(rp_id=ctx.settings.rp_id)
    token = tokens.issue(
        ctx.keys.jwt,
        kind="wa_auth",
        sub="passkey",
        ttl_s=tokens.CHALLENGE_TTL_S,
        chal=_b64url(challenge),
    )
    return options, token


async def passkey_authenticate(
    ctx: Ctx, challenge_token: str, credential: dict[str, Any]
) -> IssuedSession:
    try:
        claims = tokens.decode(ctx.keys.jwt, challenge_token, kind="wa_auth")
        raw_id, user_handle = passkeys.credential_ids(credential)
    except (tokens.TokenError, passkeys.PasskeyError):
        raise AuthFailed from None
    cred = (
        await ctx.db.execute(
            select(WebauthnCredential)
            .where(WebauthnCredential.credential_id == raw_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if cred is None:
        await audit.record(
            ctx.db,
            ctx.keys,
            action="passkey_failed",
            user_id=None,
            ip=ctx.ip,
            detail={"reason": "unknown_credential"},
        )
        raise AuthFailed
    # A challenge issued before the last successful use cannot be used again (no replay).
    issued_ms = int(claims.get("iat_ms", 0))
    replayed = cred.last_used_at is not None and issued_ms <= int(
        cred.last_used_at.timestamp() * 1000
    )
    wrong_user = user_handle is not None and user_handle != cred.user_id.bytes
    try:
        if replayed or wrong_user:
            raise passkeys.PasskeyError("replayed or wrong user handle")
        new_count = passkeys.verify_authentication(
            credential,
            challenge=_unb64url(str(claims.get("chal", ""))),
            rp_id=ctx.settings.rp_id,
            origin=ctx.settings.rp_origin,
            public_key=cred.public_key,
            sign_count=cred.sign_count,
        )
    except passkeys.PasskeyError:
        await audit.record(
            ctx.db,
            ctx.keys,
            action="passkey_failed",
            user_id=cred.user_id,
            ip=ctx.ip,
            entity="webauthn_credentials",
            entity_id=cred.id,
        )
        raise AuthFailed from None
    user = await ctx.db.get(User, cred.user_id, with_for_update=True)
    if user is None:  # pragma: no cover - foreign key cascade makes this impossible
        raise AuthFailed
    cred.sign_count = new_count
    cred.last_used_at = utcnow()
    _clear_failures(user, full_sign_in=True)
    await audit.record(
        ctx.db,
        ctx.keys,
        action="passkey_login",
        user_id=user.id,
        ip=ctx.ip,
        entity="webauthn_credentials",
        entity_id=cred.id,
    )
    return await _start_session(ctx, user, "passkey")


async def make_admin(db: AsyncSession, keys: Keys, *, email: str) -> None:
    """CLI: give an existing account the admin role."""
    user = await find_user(db, keys, email, lock=True)
    if user is None:
        raise UserNotFound("No user with this email")
    user.role = "admin"
    await audit.record(db, keys, action="admin_granted", user_id=user.id, actor="cli")


async def revoke_access(db: AsyncSession, keys: Keys, *, email: str) -> dict[str, int]:
    """CLI: delete the passkeys and revoke every device and session of a user (lost or stolen
    device). The password and TOTP are left as they are; use reset-password for those."""
    user = await find_user(db, keys, email, lock=True)
    if user is None:
        raise UserNotFound("No user with this email")
    now = utcnow()
    passkeys_deleted = await db.execute(
        delete(WebauthnCredential).where(WebauthnCredential.user_id == user.id)
    )
    devices_revoked = await db.execute(
        update(Device)
        .where(Device.user_id == user.id, Device.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    sessions_revoked = await db.execute(
        update(Session)
        .where(Session.user_id == user.id, Session.revoked_at.is_(None))
        .values(revoked_at=now, revoked_reason="access_revoked")
    )
    counts = {
        "passkeys": int(getattr(passkeys_deleted, "rowcount", 0) or 0),
        "devices": int(getattr(devices_revoked, "rowcount", 0) or 0),
        "sessions": int(getattr(sessions_revoked, "rowcount", 0) or 0),
    }
    await audit.record(
        db, keys, action="access_revoked", user_id=user.id, actor="cli", detail=dict(counts)
    )
    return counts


# ---------------------------------------------------------------- devices


async def add_device(
    ctx: Ctx, user: User, name: str, platform: str = "android"
) -> tuple[Device, str]:
    active = await ctx.db.scalar(
        select(func.count())
        .select_from(Device)
        .where(Device.user_id == user.id, Device.revoked_at.is_(None))
    )
    if (active or 0) >= MAX_DEVICES:
        raise TooManyDevices
    token = f"dev_{secrets.token_urlsafe(32)}"
    device = Device(
        id=uuid7(),
        user_id=user.id,
        name_enc=encrypt(data_key(ctx.keys, user), name, column="devices.name_enc"),
        platform=platform,
        token_hash=_device_hash(ctx.keys, token),
    )
    ctx.db.add(device)
    await audit.record(
        ctx.db,
        ctx.keys,
        action="device_added",
        user_id=user.id,
        ip=ctx.ip,
        entity="devices",
        entity_id=device.id,
    )
    await ctx.db.flush()
    return device, token


async def list_devices(ctx: Ctx, user: User) -> list[tuple[Device, str]]:
    """Devices that are not revoked, oldest first, with their decrypted names."""
    rows = await ctx.db.execute(
        select(Device)
        .where(Device.user_id == user.id, Device.revoked_at.is_(None))
        .order_by(Device.created_at, Device.id)
    )
    key = data_key(ctx.keys, user)
    return [(d, decrypt(key, d.name_enc, column="devices.name_enc")) for d in rows.scalars()]


async def remove_device(ctx: Ctx, user_id: uuid.UUID, device_id: uuid.UUID) -> bool:
    device = await ctx.db.get(Device, device_id, with_for_update=True)
    if device is None or device.user_id != user_id or device.revoked_at is not None:
        return False
    device.revoked_at = utcnow()
    await audit.record(
        ctx.db,
        ctx.keys,
        action="device_removed",
        user_id=user_id,
        ip=ctx.ip,
        entity="devices",
        entity_id=device_id,
    )
    return True


async def device_by_token(db: AsyncSession, keys: Keys, token: str) -> Device | None:
    """Resolve a device token (ingest routes only). Revoked devices are refused."""
    if not token.startswith("dev_"):
        return None
    device = (
        await db.execute(select(Device).where(Device.token_hash == _device_hash(keys, token)))
    ).scalar_one_or_none()
    if device is None or device.revoked_at is not None:
        return None
    owner = await db.get(User, device.user_id)
    return device if owner is not None and owner.status == "active" else None
