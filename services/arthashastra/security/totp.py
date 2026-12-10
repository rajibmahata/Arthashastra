"""TOTP (RFC 6238, 30 s steps, 6 digits) with replay protection by last accepted step."""

from __future__ import annotations

import hmac
import re
import secrets

import pyotp

STEP_SECONDS = 30
ISSUER = "Arthashastra"
_CODE = re.compile(r"[0-9]{6}")

# Recovery codes: 10 characters from an alphabet without look-alikes (about 49 bits each).
RECOVERY_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"
RECOVERY_COUNT = 10


def new_secret() -> str:
    return pyotp.random_base32()


def provisioning_uri(secret: str, account_name: str) -> str:
    return pyotp.TOTP(secret).provisioning_uri(name=account_name, issuer_name=ISSUER)


def is_totp_code(code: str) -> bool:
    return _CODE.fullmatch(code) is not None


def match_step(secret: str, code: str, *, now: float, last_step: int | None) -> int | None:
    """Return the time step ``code`` belongs to (one step of clock drift either side), or None.

    A step at or before ``last_step`` is never accepted, so a code cannot be used twice.
    """
    if not is_totp_code(code):
        return None
    totp = pyotp.TOTP(secret)
    current = int(now // STEP_SECONDS)
    found: int | None = None
    for step in (current - 1, current, current + 1):
        if last_step is not None and step <= last_step:
            continue
        if hmac.compare_digest(totp.at(step * STEP_SECONDS), code) and found is None:
            found = step
    return found


def new_recovery_codes() -> list[str]:
    def one() -> str:
        raw = "".join(secrets.choice(RECOVERY_ALPHABET) for _ in range(10))
        return f"{raw[:5]}-{raw[5:]}"

    return [one() for _ in range(RECOVERY_COUNT)]


def normalise_recovery_code(code: str) -> str:
    return "".join(c for c in code.lower() if c.isalnum())
