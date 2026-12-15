"""Stores the lines of an uploaded statement. Called by the API in the request that read the
file (ADR 001); the reconcile job is queued in the same transaction.

A line is a raw event without text. Its HMAC covers the account, the line and its position
among equal lines, so uploading again adds nothing and two equal lines both count (plan M5 D3).
"""

from __future__ import annotations

import json
import re
import uuid
from collections import Counter
from collections.abc import Sequence
from datetime import datetime, time
from zoneinfo import ZoneInfo

from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from arthashastra.agents import matching
from arthashastra.db.models import RawEvent, User
from arthashastra.parsers.sms.codes import extract_codes, mode_for
from arthashastra.parsers.sms.parse import ParsedSms
from arthashastra.parsers.statements.parse import StatementLine
from arthashastra.security.crypto import Keys

IST = ZoneInfo("Asia/Kolkata")
_VPA = re.compile(r"(?<![\w.-])([\w.-]{2,}@[a-z]{2,})", re.IGNORECASE)
_UPI_PATH = re.compile(r"\bUPI[/-](?:P2[AM][/-])?\d{6,}[/-]([^/-]{2,40})", re.IGNORECASE)
_PREFIX = re.compile(r"^(?:(?:UPI|IMPS|NEFT|RTGS|POS|ECOM|BIL|ONL|ACH|NACH)[\s/-]+)+", re.I)
# Long numbers and masked card numbers never go into a counterparty name.
# One run of digits and mask marks, matched in a single pass whatever its length.
_NUMBER = re.compile(r"(?<![A-Za-z0-9*])[0-9Xx*]{4,}(?![A-Za-z0-9*])")


def _hide(match: re.Match[str]) -> str:
    run = match.group()
    digits = sum(c.isdigit() for c in run)
    masked = digits < len(run)
    return " " if digits >= 6 or (masked and digits >= 2) else run


def counterparty_of(narration: str, mode: str) -> str | None:
    """The other side of a line, as far as M6 needs it for normalising."""
    if mode == "atm":
        return None
    for pattern in (_VPA, _UPI_PATH):
        found = pattern.search(narration)
        if found:
            return found[1].strip()
    name = _NUMBER.sub(_hide, _PREFIX.sub("", narration[:500]))
    return " ".join(name.split()).strip(" -/:.")[:80] or None


async def import_lines(
    db: AsyncSession,
    keys: Keys,
    user: User,
    account_id: uuid.UUID,
    lines: Sequence[StatementLine],
) -> int:
    """The number of lines not seen before."""
    await matching.lock_user(db, user.id)
    seen: Counter[str] = Counter()
    new = 0
    for line in lines:
        identity = json.dumps(
            [
                str(account_id),
                line.ref_no,
                line.date.isoformat(),
                line.amount_paise,
                line.direction,
                " ".join(line.narration.split()).upper(),
                line.balance_paise,
            ]
        )
        seen[identity] += 1
        at = datetime.combine(line.date, time(12), IST)  # a statement gives no time of day
        event_id = await db.scalar(
            insert(RawEvent)
            .values(
                user_id=user.id,
                source="statement",
                body_hmac=keys.token_hash(
                    f"{identity}{seen[identity]}", purpose="raw_events.body_hmac"
                ),
                received_at=at,
                status="parsed",
            )
            .on_conflict_do_nothing(index_elements=["user_id", "body_hmac"])
            .returning(RawEvent.id)
        )
        if event_id is None:
            continue
        new += 1
        codes = extract_codes(line.narration)
        mode = mode_for(codes)
        parsed = ParsedSms(
            amount_paise=line.amount_paise,
            direction=line.direction,
            mode=mode,
            account_last4=None,
            account_kind="bank",
            counterparty_raw=counterparty_of(line.narration, mode),
            ref_no=line.ref_no,
            balance_after_paise=line.balance_paise,
            occurred_at=at,
            codes=tuple(codes),
        )
        event = await db.get_one(RawEvent, event_id)
        await matching.record_transaction(db, keys, user, event, parsed, account_id=account_id)
    return new
