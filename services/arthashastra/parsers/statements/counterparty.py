"""The other side of a statement line, for normalising and rule matching on the device."""

from __future__ import annotations

import re

_VPA = re.compile(r"(?<![\w.-])([\w.-]{2,}@[a-z]{2,})", re.IGNORECASE)
_UPI_PATH = re.compile(r"\bUPI[/-](?:P2[AM][/-])?\d{6,}[/-]([^/-]{2,40})", re.IGNORECASE)
# "NACH DR " and "NEFT CR ": the side is part of the bank code, not of the name.
_PREFIX = re.compile(
    r"^(?:(?:UPI|IMPS|NEFT|RTGS|POS|ECOM|BIL|ONL|ACH|NACH)[\s/-]+(?:(?:DR|CR)[\s/-]+)?)+", re.I
)

# Long numbers and masked card numbers never go into a counterparty name.
# One run of digits and mask marks, matched in a single pass whatever its length.
_NUMBER = re.compile(r"(?<![A-Za-z0-9*])[0-9Xx*]{4,}(?![A-Za-z0-9*])")


def _hide(match: re.Match[str]) -> str:
    run = match.group()
    digits = sum(c.isdigit() for c in run)
    masked = digits < len(run)
    return " " if digits >= 6 or (masked and digits >= 2) else run


def counterparty_of(narration: str, mode: str) -> str | None:
    if mode == "atm":
        return None
    for pattern in (_VPA, _UPI_PATH):
        found = pattern.search(narration)
        if found:
            return found[1].strip()
    name = _NUMBER.sub(_hide, _PREFIX.sub("", narration[:500]))
    return " ".join(name.split()).strip(" -/:.")[:80] or None
