"""argon2id password hashing (argon2-cffi defaults, RFC 9106 low-memory profile)."""

from __future__ import annotations

import asyncio
from functools import lru_cache
from weakref import WeakKeyDictionary

import anyio
import anyio.to_thread
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

MIN_LENGTH = 12
MAX_LENGTH = 256
# argon2id uses 64 MiB and about 50 ms of CPU per call. Run it in worker threads so the event
# loop keeps serving, and at most 2 at a time per process so a login burst cannot exhaust the
# api memory limit.
ARGON2_THREADS = 2

_hasher = PasswordHasher()


class PasswordPolicyError(ValueError):
    pass


def check_policy(password: str) -> None:
    if len(password) < MIN_LENGTH:
        raise PasswordPolicyError(f"Password must have at least {MIN_LENGTH} characters")
    if len(password) > MAX_LENGTH:
        raise PasswordPolicyError(f"Password must have at most {MAX_LENGTH} characters")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerificationError, InvalidHashError):
        return False


@lru_cache(maxsize=1)
def _dummy_hash() -> str:
    return _hasher.hash("timing-equaliser-not-a-password")


def verify_dummy(password: str) -> None:
    """Spend the same time as a real check when the email is unknown (no user enumeration)."""
    verify_password(_dummy_hash(), password)


def needs_rehash(password_hash: str) -> bool:
    return _hasher.check_needs_rehash(password_hash)


_limiters: WeakKeyDictionary[asyncio.AbstractEventLoop, anyio.CapacityLimiter] = WeakKeyDictionary()


def argon2_limiter() -> anyio.CapacityLimiter:
    """One limiter per event loop (a CLI run creates its own loop)."""
    loop = asyncio.get_running_loop()
    limiter = _limiters.get(loop)
    if limiter is None:
        limiter = anyio.CapacityLimiter(ARGON2_THREADS)
        _limiters[loop] = limiter
    return limiter


async def hash_password_async(password: str) -> str:
    return await anyio.to_thread.run_sync(hash_password, password, limiter=argon2_limiter())


async def verify_password_async(password_hash: str, password: str) -> bool:
    # Look the function up at call time so tests can count calls.
    return await anyio.to_thread.run_sync(
        _call_verify, password_hash, password, limiter=argon2_limiter()
    )


async def verify_dummy_async(password: str) -> None:
    await anyio.to_thread.run_sync(verify_dummy, password, limiter=argon2_limiter())


def _call_verify(password_hash: str, password: str) -> bool:
    return verify_password(password_hash, password)
