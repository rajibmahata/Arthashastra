"""Signed tokens (HS256 with JWT_KEY). Each kind has its own audience, so a pending or
passkey challenge token is never accepted where an access token is expected."""

from __future__ import annotations

import time
import uuid
from typing import Any, Literal

import jwt

ISSUER = "arthashastra"
ACCESS_TTL_S = 15 * 60
PENDING_TTL_S = 5 * 60
CHALLENGE_TTL_S = 5 * 60

Kind = Literal["access", "pending", "wa_reg", "wa_auth", "recovery_reset"]


class TokenError(Exception):
    pass


def issue(key: bytes, *, kind: Kind, sub: str, ttl_s: int, **extra: Any) -> str:
    now = time.time()
    payload: dict[str, Any] = {
        "iss": ISSUER,
        "aud": f"{ISSUER}:{kind}",
        "sub": sub,
        "iat": int(now),
        "iat_ms": int(now * 1000),
        "exp": int(now) + ttl_s,
        "jti": uuid.uuid4().hex,
        **extra,
    }
    return jwt.encode(payload, key, algorithm="HS256")


def decode(key: bytes, token: str, *, kind: Kind) -> dict[str, Any]:
    try:
        claims: dict[str, Any] = jwt.decode(
            token,
            key,
            algorithms=["HS256"],
            audience=f"{ISSUER}:{kind}",
            issuer=ISSUER,
            options={"require": ["exp", "iat", "sub", "aud", "iss"]},
        )
    except jwt.PyJWTError as exc:
        raise TokenError("invalid token") from exc
    return claims
