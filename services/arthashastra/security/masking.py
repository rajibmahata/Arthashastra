"""Masking for display and before any LLM call (docs/07-SECURITY.md).

``mask_for_llm`` removes account and card numbers, UPI IDs, phone numbers, emails, PAN and a
caller-supplied list of known names. Amounts and dates are kept because classification needs
them. Patterns are deliberately broad: a false positive costs a little context, a miss leaks PII.
"""

from __future__ import annotations

import re
from collections.abc import Iterable

TOKENS: dict[str, str] = {
    "email": "[EMAIL]",
    "upi": "[UPI]",
    "pan": "[PAN]",
    "card": "[CARD]",
    "phone": "[PHONE]",
    "account": "[ACCOUNT]",
    "name": "[NAME]",
}

# Private-use characters mark replaced spans while later patterns run, so a later pattern (or
# a known name) can never match inside an inserted token. Input private-use characters are
# dropped first.
_PRIVATE_USE = re.compile("[-\U000f0000-\U0010ffff]")
_MARK_BASE = 0xF0000

_EMAIL = re.compile(r"[\w.+\-]+@[\w\-]+(?:\.[\w\-]+)+")
_UPI = re.compile(r"[\w.\-]+@[A-Za-z][A-Za-z0-9]*")
# PAN, also written with a single space, hyphen, dot or underscore between the parts.
_PAN = re.compile(r"[A-Z]{5}[ \-._]?[0-9]{4}[ \-._]?[A-Z]", re.IGNORECASE)
# 9 or more digits, optionally split by a single space, hyphen, dot or underscore: account
# numbers (9 to 18 digits), cards, phone numbers with or without +91, UPI and bank references.
# Amounts keep their commas and stay readable; very large amounts written without commas
# may be masked, which is the safe direction.
_LONG_NUMBER = re.compile(r"\d(?:[ \-._]?\d){8,}")
# Bank-masked references such as "XX1234", "A/c no. x9012", "card ending 4321".
_ACCOUNT_REF = re.compile(
    r"(?P<label>(?:\b(?:a/?c|acct|account|card)\b(?:\s*(?:no\.?|number|ending(?:\s+with)?))?"
    r"\s*[:#.\-]?\s*[x*]*|[x*]{2,})\s*)(?P<num>\d{3,8})",
    re.IGNORECASE,
)


def _luhn_ok(digits: str) -> bool:
    total = 0
    for i, ch in enumerate(reversed(digits)):
        d = int(ch)
        if i % 2 == 1:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    return total % 10 == 0


def _number_kind(match: str) -> str:
    digits = "".join(c for c in match if c.isdigit())
    if len(digits) == 10 and digits[0] in "6789":
        return "phone"
    if len(digits) in (11, 12) and digits[-10] in "6789" and digits[:-10] in ("0", "91"):
        return "phone"
    if 15 <= len(digits) <= 16 and digits.isascii() and _luhn_ok(digits):
        return "card"
    return "account"


class _Masker:
    def __init__(self) -> None:
        self.found: list[str] = []

    def mark(self, kind: str) -> str:
        self.found.append(TOKENS[kind])
        return chr(_MARK_BASE + len(self.found) - 1)

    def expand(self, text: str) -> str:
        return _PRIVATE_USE.sub(lambda m: self.found[ord(m.group()) - _MARK_BASE], text)


def _name_patterns(known_names: Iterable[str]) -> list[re.Pattern[str]]:
    candidates: set[str] = set()
    for raw in known_names:
        name = " ".join(_PRIVATE_USE.sub("", raw).split())
        if sum(c.isalpha() for c in name) < 2:
            continue
        candidates.add(name)
        candidates.update(p for p in name.split(" ") if sum(c.isalpha() for c in p) >= 3)
    ordered = sorted(candidates, key=len, reverse=True)
    return [
        re.compile(r"\s+".join(re.escape(part) for part in n.split(" ")), re.IGNORECASE)
        for n in ordered
    ]


def mask_for_llm(text: str, known_names: Iterable[str] = ()) -> str:
    """Return ``text`` with PII replaced by tokens such as ``[UPI]`` and ``[ACCOUNT]``."""
    m = _Masker()
    out = _PRIVATE_USE.sub("", text)
    out = _EMAIL.sub(lambda _: m.mark("email"), out)
    out = _UPI.sub(lambda _: m.mark("upi"), out)
    out = _PAN.sub(lambda _: m.mark("pan"), out)
    out = _LONG_NUMBER.sub(lambda x: m.mark(_number_kind(x.group())), out)
    out = _ACCOUNT_REF.sub(lambda x: x.group("label") + m.mark("account"), out)
    for pattern in _name_patterns(known_names):
        out = pattern.sub(lambda _: m.mark("name"), out)
    return m.expand(out)


def mask_account(value: str) -> str:
    """Display form of an account or card: ``xx`` plus the last 4 digits."""
    digits = "".join(c for c in value if c.isdigit())
    return "xx" + digits[-4:] if len(digits) >= 4 else "xxxx"


def mask_upi(value: str) -> str:
    local, sep, handle = value.partition("@")
    if not sep:
        return "***"
    return f"{local[:1]}***@{handle}"


def mask_email(value: str) -> str:
    return mask_upi(value)


def mask_name(value: str) -> str:
    return " ".join(f"{part[0]}***" for part in value.split())
