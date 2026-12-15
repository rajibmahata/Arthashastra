"""One payment, one transaction (docs/05 rule 1, plan M4 D2, D3 and D5).

- ``record_transaction``: stores a parsed payment, or links its event to the transaction that
  already has the same reference. The database refuses a repeated reference, so this is decided
  before inserting.
- ``merge_close``: merges two reports of one payment when one of them has no reference: same
  account, amount and direction within 3 minutes. Never two without a reference (two card
  swipes look like that), and never different payees or balances.

- ``merge_statement``: joins a statement line with the SMS of the same payment. A statement
  gives no time of day, so: same account, amount and direction, at most one day apart, and only
  when exactly one fits on each side (plan M5 D4 and D5).

All hold a lock per user, so two jobs cannot insert the same payment side by side.
"""

from __future__ import annotations

import re
import uuid
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import or_, select, text, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from arthashastra.db.models import (
    Account,
    Counterparty,
    PaymentId,
    RawEvent,
    Transaction,
    TransactionSource,
    Upload,
    User,
)
from arthashastra.parsers.sms.parse import ParsedSms
from arthashastra.parsers.sms.senders import is_institution
from arthashastra.security import auth_service
from arthashastra.security.crypto import Keys, encrypt

WINDOW = timedelta(minutes=3)
IST = ZoneInfo("Asia/Kolkata")
_PHONE_HANDLE = re.compile(r"(?:\+?91)?\d{10}@\w+")


async def lock_user(db: AsyncSession, user_id: uuid.UUID) -> None:
    """Held until the transaction of ``db`` ends."""
    await db.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
        {"key": f"ledger:{user_id}"},
    )


async def _account(
    db: AsyncSession, keys: Keys, user: User, header: str | None, parsed: ParsedSms
) -> uuid.UUID | None:
    """The registered account the message speaks about, or None if that is not certain."""
    last4 = parsed.account_last4
    if last4 is None:
        return None
    kinds = ("card",) if parsed.account_kind == "card" else ("bank", "wallet")
    rows = await db.execute(
        select(Account.id, Account.institution).where(
            Account.user_id == user.id,
            Account.kind.in_(kinds),
            Account.last4_hmac == keys.search_key(last4, purpose="accounts.last4"),
        )
    )
    # A statement line has no sender header: its account is chosen by last 4 alone.
    matches: list[uuid.UUID] = [
        r.id for r in rows if header is None or is_institution(header, r.institution)
    ]
    if len(matches) == 1:
        return matches[0]
    if not matches and parsed.account_kind == "card":
        card: uuid.UUID | None = await db.scalar(
            select(PaymentId.account_id).where(
                PaymentId.user_id == user.id,
                PaymentId.kind == "card",
                PaymentId.value_hmac == keys.search_key(last4, purpose="payment_ids.value"),
            )
        )
        return card
    return None


async def _counterparty(
    db: AsyncSession, keys: Keys, user: User, name: str | None
) -> uuid.UUID | None:
    if name is None:
        return None
    name_hmac = keys.search_key(name, purpose="counterparties.name")
    data_key = auth_service.data_key(keys, user)
    await db.execute(
        insert(Counterparty)
        .values(
            user_id=user.id,
            # Provisional: M6 matches the directory and decides the kind.
            kind="person" if _PHONE_HANDLE.fullmatch(name) else "merchant",
            name_enc=encrypt(data_key, name, column="counterparties.name_enc"),
            name_hmac=name_hmac,
            normalized_hmac=keys.search_key(name, purpose="counterparties.normalized"),
        )
        .on_conflict_do_nothing(index_elements=["user_id", "name_hmac"])
    )
    return await db.scalar(
        select(Counterparty.id).where(
            Counterparty.user_id == user.id, Counterparty.name_hmac == name_hmac
        )
    )


def _fill(
    target: Transaction,
    *,
    account_id: uuid.UUID | None,
    counterparty_id: uuid.UUID | None,
    ref_no_hmac: bytes | None,
    balance_after_paise: int | None,
    mode: str,
    codes: list[str],
) -> None:
    """Take from a second report only what the transaction does not know yet."""
    target.account_id = target.account_id or account_id
    target.counterparty_id = target.counterparty_id or counterparty_id
    target.ref_no_hmac = target.ref_no_hmac or ref_no_hmac
    if target.balance_after_paise is None:
        target.balance_after_paise = balance_after_paise
    if target.mode == "other":
        target.mode = mode
    target.codes = list(dict.fromkeys([*target.codes, *codes]))


def _link(db: AsyncSession, transaction: Transaction, event: RawEvent) -> None:
    db.add(
        TransactionSource(
            user_id=event.user_id, transaction_id=transaction.id, raw_event_id=event.id
        )
    )


async def _sources(db: AsyncSession, transaction_id: uuid.UUID) -> set[str]:
    return set(
        await db.scalars(
            select(RawEvent.source)
            .join(TransactionSource, TransactionSource.raw_event_id == RawEvent.id)
            .where(TransactionSource.transaction_id == transaction_id)
        )
    )


async def record_transaction(
    db: AsyncSession,
    keys: Keys,
    user: User,
    event: RawEvent,
    parsed: ParsedSms,
    *,
    header: str | None = None,
    account_id: uuid.UUID | None = None,
) -> uuid.UUID | None:
    """The id of a new transaction, or None if the event joined an existing one."""
    await lock_user(db, user.id)
    account_id = account_id or await _account(db, keys, user, header, parsed)
    # Statements pad references with zeros.
    number = (parsed.ref_no or "").lstrip("0")
    ref = keys.search_key(number, purpose="transactions.ref_no") if number else None
    fields = {
        "account_id": account_id,
        "counterparty_id": await _counterparty(db, keys, user, parsed.counterparty_raw),
        "ref_no_hmac": ref,
        "balance_after_paise": parsed.balance_after_paise,
        "mode": parsed.mode,
        "codes": list(parsed.codes),
    }
    if ref is not None:
        query = select(Transaction).where(
            Transaction.user_id == user.id,
            Transaction.amount_paise == parsed.amount_paise,
            Transaction.direction == parsed.direction,
            Transaction.ref_no_hmac == ref,
        )
        if account_id is not None:
            query = query.where(
                or_(Transaction.account_id == account_id, Transaction.account_id.is_(None))
            )
        same = await db.scalar(
            query.order_by(Transaction.account_id.asc().nulls_last(), Transaction.created_at).limit(
                1
            )
        )
        if same is not None:
            # Two lines of one statement are two payments, whatever their reference says.
            if event.source == "statement" and "statement" in await _sources(db, same.id):
                fields["ref_no_hmac"] = None  # the database allows a reference once
            else:
                _fill(same, **fields)  # type: ignore[arg-type]
                _link(db, same, event)
                return None
    new = Transaction(
        user_id=user.id,
        occurred_at=parsed.occurred_at,
        amount_paise=parsed.amount_paise,
        direction=parsed.direction,
        status="parsed",
        **fields,
    )
    db.add(new)
    await db.flush()
    _link(db, new, event)
    return new.id


def _compatible(one: Transaction, other: Transaction) -> bool:
    """False if the references or the balances prove two different payments."""
    pairs = (
        (one.ref_no_hmac, other.ref_no_hmac),
        (one.balance_after_paise, other.balance_after_paise),
    )
    return all(a is None or b is None or a == b for a, b in pairs)


async def _locked(db: AsyncSession, transaction_id: uuid.UUID) -> Transaction | None:
    user_id = await db.scalar(select(Transaction.user_id).where(Transaction.id == transaction_id))
    if user_id is None:
        return None
    await lock_user(db, user_id)
    return await db.get(Transaction, transaction_id)


async def _absorb(db: AsyncSession, keep: Transaction, drop: Transaction) -> None:
    """Move the sources of ``drop`` to ``keep`` and delete it."""
    await db.execute(
        update(TransactionSource)
        .where(TransactionSource.transaction_id == drop.id)
        .values(transaction_id=keep.id)
    )
    taken = {
        "account_id": drop.account_id,
        "counterparty_id": drop.counterparty_id,
        "ref_no_hmac": drop.ref_no_hmac,
        "balance_after_paise": drop.balance_after_paise,
        "mode": drop.mode,
        "codes": drop.codes,
    }
    await db.delete(drop)
    await db.flush()  # before the reference moves over: it is unique
    _fill(keep, **taken)  # type: ignore[arg-type]
    await db.flush()


async def merge_close(db: AsyncSession, transaction_id: uuid.UUID) -> uuid.UUID:
    """The id that now stands for this payment."""
    one = await _locked(db, transaction_id)
    if one is None or one.account_id is None:
        return transaction_id  # merged meanwhile, or nothing to tell two accounts apart
    if await _sources(db, one.id) == {"statement"}:
        return one.id  # no time of day: merge_statement decides
    near = await db.scalars(
        select(Transaction).where(
            Transaction.user_id == one.user_id,
            Transaction.id != one.id,
            Transaction.account_id == one.account_id,
            Transaction.amount_paise == one.amount_paise,
            Transaction.direction == one.direction,
            Transaction.occurred_at.between(one.occurred_at - WINDOW, one.occurred_at + WINDOW),
        )
    )
    candidates = [
        other
        for other in near.all()
        # Exactly one report has a reference. Two without one are as likely two purchases.
        if (one.ref_no_hmac is None) != (other.ref_no_hmac is None)
        and (
            one.counterparty_id is None
            or other.counterparty_id is None
            or one.counterparty_id == other.counterparty_id
        )
        and _compatible(one, other)
        and await _sources(db, other.id) != {"statement"}
    ]
    if not candidates:
        return one.id
    other = min(candidates, key=lambda t: (abs(t.occurred_at - one.occurred_at), t.created_at))
    keep, drop = sorted((one, other), key=lambda t: (t.created_at, t.id))
    if drop.status != "parsed":
        keep, drop = drop, keep
    if drop.status != "parsed":
        return one.id  # both already labelled: never delete those
    await _absorb(db, keep, drop)
    return keep.id


async def _counterparts(db: AsyncSession, one: Transaction, *, lines: bool) -> list[Transaction]:
    """Transactions of the other side that could be the same payment as ``one``:
    statement lines if ``lines``, else reports without a statement."""
    day = one.occurred_at.astimezone(IST).date()
    near = await db.scalars(
        select(Transaction).where(
            Transaction.user_id == one.user_id,
            Transaction.id != one.id,
            Transaction.account_id == one.account_id,
            Transaction.amount_paise == one.amount_paise,
            Transaction.direction == one.direction,
            Transaction.occurred_at >= datetime.combine(day - timedelta(days=1), time(), IST),
            Transaction.occurred_at < datetime.combine(day + timedelta(days=2), time(), IST),
        )
    )
    found = []
    for other in near.all():
        sources = await _sources(db, other.id)
        wanted = sources == {"statement"} if lines else "statement" not in sources
        if wanted and _compatible(one, other):
            found.append(other)
    return found


async def merge_statement(db: AsyncSession, transaction_id: uuid.UUID) -> uuid.UUID:
    """The id that now stands for this payment."""
    one = await _locked(db, transaction_id)
    if one is None or one.account_id is None:
        return transaction_id
    sources = await _sources(db, one.id)
    if "statement" in sources and sources != {"statement"}:
        return transaction_id  # already joined
    is_line = sources == {"statement"}
    others = await _counterparts(db, one, lines=not is_line)
    if len(others) != 1:
        return transaction_id
    if [t.id for t in await _counterparts(db, others[0], lines=is_line)] != [one.id]:
        return transaction_id
    line, report = (one, others[0]) if is_line else (others[0], one)
    # a line the owner confirmed, excluded or labelled by hand is not dropped
    if line.status in ("parsed", "auto", "needs_review") and line.rule_id != "user.manual":
        await _absorb(db, report, line)  # the report has the real time
        return report.id
    return transaction_id


async def statement_only(db: AsyncSession, upload: Upload) -> list[uuid.UUID]:
    """Transactions of the period of this upload that only statements know."""
    if upload.period_from is None or upload.period_to is None:
        return []
    rows = await db.scalars(
        select(Transaction.id)
        .where(
            Transaction.user_id == upload.user_id,
            Transaction.account_id == upload.account_id,
            Transaction.occurred_at >= datetime.combine(upload.period_from, time(), IST),
            Transaction.occurred_at
            < datetime.combine(upload.period_to + timedelta(days=1), time(), IST),
        )
        .order_by(Transaction.occurred_at, Transaction.id)
    )
    return [i for i in rows.all() if await _sources(db, i) == {"statement"}]


ensure_counterparty = _counterparty  # the manual entry endpoint uses the same rules
