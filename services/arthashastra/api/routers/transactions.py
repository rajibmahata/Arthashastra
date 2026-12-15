"""/transactions, /review-queue and /rules: list, enter, correct and teach.

Every query is scoped to the signed-in user. A correction by the user is final: rules and the
learned model never change it (plan M6 D5). Every label change is written to the audit log with
the rule id and the actor (V10).
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import func, select, tuple_
from sqlalchemy.orm import aliased

from arthashastra.agents import matching
from arthashastra.agents.classify import label_one
from arthashastra.api.deps import Context, CurrentPrincipal
from arthashastra.api.schemas.transactions import (
    MONTH,
    Preview,
    PreviewIn,
    RuleCreated,
    RuleIn,
    RuleOut,
    RulePage,
    RulePatch,
    TransactionIn,
    TransactionOut,
    TransactionPage,
    TransactionPatch,
    TransactionResult,
)
from arthashastra.classify import service
from arthashastra.classify.engine import (
    ConditionError,
    EngineRule,
    Label,
    check_user_conditions,
    evaluate,
)
from arthashastra.db.models import (
    Account,
    Counterparty,
    RawEvent,
    Rule,
    Transaction,
    TransactionSource,
)
from arthashastra.security import audit, auth_service
from arthashastra.security.crypto import decrypt, encrypt
from arthashastra.security.masking import mask_upi

transactions = APIRouter(prefix="/transactions", tags=["transactions"])
review = APIRouter(prefix="/review-queue", tags=["transactions"])
rules = APIRouter(prefix="/rules", tags=["rules"])

Limit = Annotated[int, Query(ge=1, le=200)]
MAX_USER_RULES = 200
PREVIEW_SAMPLE = 20
USER_MANUAL = service.USER_MANUAL


def _bad(message: str) -> HTTPException:
    return HTTPException(422, message)


async def _out(c: Context, user_id: uuid.UUID, rows: list[Transaction]) -> list[TransactionOut]:
    user = await _user(c, user_id)
    key = auth_service.data_key(c.keys, user)
    ids = {t.counterparty_id for t in rows if t.counterparty_id}
    names: dict[uuid.UUID, str] = {}
    if ids:
        found = await c.db.execute(
            select(Counterparty.id, Counterparty.name_enc).where(
                Counterparty.user_id == user_id, Counterparty.id.in_(ids)
            )
        )
        for cid, enc in found:
            name = decrypt(key, enc, column="counterparties.name_enc")
            names[cid] = mask_upi(name) if "@" in name else name
    index = await service.load_categories(c.db, user_id)
    return [
        TransactionOut(
            id=t.id,
            account_id=t.account_id,
            occurred_at=t.occurred_at,
            amount_paise=t.amount_paise,
            direction=t.direction,  # type: ignore[arg-type]
            mode=t.mode,
            counterparty=names.get(t.counterparty_id) if t.counterparty_id else None,
            flow_type=t.flow_type,
            category=index.by_id[t.category_id][0] if t.category_id in index.by_id else None,
            confidence=float(t.confidence) if t.confidence is not None else None,
            rule_id=t.rule_id,
            label_source=t.label_source,
            status=t.status,  # type: ignore[arg-type]
            notes=decrypt(key, t.notes_enc, column="transactions.notes_enc")
            if t.notes_enc
            else None,
        )
        for t in rows
    ]


async def _user(c: Context, user_id: uuid.UUID) -> Any:
    from arthashastra.db.models import User

    return await c.db.get_one(User, user_id)


def _month_range(month: str) -> tuple[datetime, datetime]:
    if not MONTH.fullmatch(month):
        raise _bad("month must look like 2026-12")
    y, m = int(month[:4]), int(month[5:])
    start = datetime(y, m, 1, tzinfo=service.IST)
    end = datetime(y + (m == 12), m % 12 + 1, 1, tzinfo=service.IST)
    return start.astimezone(UTC), end.astimezone(UTC)


async def _own(c: Context, user_id: uuid.UUID, transaction_id: uuid.UUID) -> Transaction:
    txn = await c.db.scalar(
        select(Transaction).where(Transaction.id == transaction_id, Transaction.user_id == user_id)
    )
    if txn is None:
        raise HTTPException(404, "Transaction not found")
    return txn


def _leaf(index: service.CategoryIndex, key: str) -> tuple[uuid.UUID, str]:
    """A category the user may use: a level 2 or 3 category, never a flow type itself."""
    found = index.resolve(key)
    if found is None or index.parent.get(found[0]) is None:
        raise _bad("Choose a category from the list")
    return found


def _paged(rows: list[Transaction], limit: int) -> tuple[list[Transaction], uuid.UUID | None]:
    return rows[:limit], rows[limit - 1].id if len(rows) > limit else None


async def _after(c: Context, user_id: uuid.UUID, cursor: uuid.UUID) -> Transaction:
    return await _own(c, user_id, cursor)


# ---------------------------------------------------------------- list


@transactions.get("", response_model=TransactionPage)
async def list_transactions(
    p: CurrentPrincipal,
    c: Context,
    month: str | None = None,
    flow: str | None = Query(default=None, max_length=16),
    category: str | None = Query(default=None, max_length=64),
    status: str | None = Query(default=None, max_length=16),
    q: str | None = Query(default=None, min_length=1, max_length=64),
    cursor: uuid.UUID | None = None,
    limit: Limit = 50,
) -> TransactionPage:
    query = select(Transaction).where(Transaction.user_id == p.user.id)
    if month:
        start, end = _month_range(month)
        query = query.where(Transaction.occurred_at >= start, Transaction.occurred_at < end)
    if flow:
        query = query.where(Transaction.flow_type == flow)
    if status:
        query = query.where(Transaction.status == status)
    if category:
        index = await service.load_categories(c.db, p.user.id)
        found = index.resolve(category)
        if found is None:
            raise _bad("Unknown category")
        query = query.where(Transaction.category_id == found[0])
    if q:
        # exact name of a payee, through its search key: names are encrypted
        query = query.join(Counterparty, Counterparty.id == Transaction.counterparty_id).where(
            Counterparty.name_hmac == c.keys.search_key(q, purpose="counterparties.name")
        )
    if cursor is not None:
        last = await _after(c, p.user.id, cursor)
        query = query.where(
            tuple_(Transaction.occurred_at, Transaction.id) < tuple_(last.occurred_at, last.id)
        )
    rows = list(
        await c.db.scalars(
            query.order_by(Transaction.occurred_at.desc(), Transaction.id.desc()).limit(limit + 1)
        )
    )
    page, nxt = _paged(rows, limit)
    return TransactionPage(items=await _out(c, p.user.id, page), next_cursor=nxt)


@review.get("", response_model=TransactionPage)
async def review_queue(
    p: CurrentPrincipal, c: Context, cursor: uuid.UUID | None = None, limit: Limit = 50
) -> TransactionPage:
    """Items that need a decision, the largest amounts first."""
    query = select(Transaction).where(
        Transaction.user_id == p.user.id, Transaction.status == "needs_review"
    )
    if cursor is not None:
        last = await _after(c, p.user.id, cursor)
        query = query.where(
            tuple_(Transaction.amount_paise, Transaction.id) < tuple_(last.amount_paise, last.id)
        )
    rows = list(
        await c.db.scalars(
            query.order_by(Transaction.amount_paise.desc(), Transaction.id.desc()).limit(limit + 1)
        )
    )
    page, nxt = _paged(rows, limit)
    return TransactionPage(items=await _out(c, p.user.id, page), next_cursor=nxt)


# ---------------------------------------------------------------- manual entry


@transactions.post("", response_model=TransactionOut, status_code=201)
async def add_transaction(body: TransactionIn, p: CurrentPrincipal, c: Context) -> TransactionOut:
    index = await service.load_categories(c.db, p.user.id)
    category_id, flow = _leaf(index, body.category)
    if body.account_id is not None:
        owned = await c.db.scalar(
            select(Account.id).where(Account.id == body.account_id, Account.user_id == p.user.id)
        )
        if owned is None:
            raise HTTPException(404, "Account not found")
    key = auth_service.data_key(c.keys, p.user)
    await matching.lock_user(c.db, p.user.id)
    event = RawEvent(
        user_id=p.user.id,
        source="manual",
        body_hmac=c.keys.token_hash(str(uuid.uuid4()), purpose="raw_events.body_hmac"),
        received_at=body.occurred_at,
        status="parsed",
    )
    c.db.add(event)
    await c.db.flush()
    txn = Transaction(
        user_id=p.user.id,
        account_id=body.account_id,
        occurred_at=body.occurred_at,
        amount_paise=body.amount_paise,
        direction=body.direction,
        mode=body.mode,
        counterparty_id=await matching.ensure_counterparty(c.db, c.keys, p.user, body.counterparty),
        flow_type=flow,
        category_id=category_id,
        confidence=Decimal(1),
        rule_id=USER_MANUAL,
        label_source="user",
        status="confirmed",
        notes_enc=(
            encrypt(key, body.notes, column="transactions.notes_enc") if body.notes else None
        ),
    )
    c.db.add(txn)
    await c.db.flush()
    c.db.add(TransactionSource(user_id=p.user.id, transaction_id=txn.id, raw_event_id=event.id))
    await _audit(c, p.user.id, "transaction.created", txn, {"source": "manual"})
    await c.db.commit()
    return (await _out(c, p.user.id, [txn]))[0]


async def _audit(
    c: Context, user_id: uuid.UUID, action: str, txn: Transaction, detail: dict[str, Any]
) -> None:
    await audit.record(
        c.db,
        c.keys,
        action=action,
        user_id=user_id,
        entity="transactions",
        entity_id=txn.id,
        ip=c.ip,
        detail={
            "rule_id": txn.rule_id,
            "category_id": str(txn.category_id) if txn.category_id else None,
            **detail,
        },
    )


# ---------------------------------------------------------------- correction


def _party_rule(party: Counterparty, txn: Transaction) -> dict[str, Any]:
    return {
        "all": [
            {"op": "eq", "field": "counterparty_hmac", "value": party.name_hmac.hex()},
            {"op": "direction", "value": txn.direction},
        ]
    }


async def _make_rule(
    c: Context, ctx: service.Context, txn: Transaction, category_id: uuid.UUID, flow: str,
    key: str, conditions: dict[str, Any], priority: int,
) -> Rule:  # fmt: skip
    count = await c.db.scalar(
        select(func.count()).where(Rule.user_id == ctx.user.id, Rule.created_by == "user")
    )
    if (count or 0) >= MAX_USER_RULES:
        raise HTTPException(409, "You have reached the limit of your own rules. Remove one first")
    rule = Rule(
        user_id=ctx.user.id,
        priority=priority,
        layer="user",
        conditions=conditions,
        action={"flow_type": flow, "category_id": str(category_id)},
        created_by="user",
        active=True,
    )
    c.db.add(rule)
    await c.db.flush()
    return rule


async def _reapply(c: Context, ctx: service.Context, rule: Rule, key: str, flow: str) -> int:
    engine_rule = EngineRule(f"user.{rule.id}", "user", rule.priority, rule.conditions, flow, key)
    changed = await service.reapply_rule(c.db, ctx, engine_rule, rule.id)
    rule.hits += changed
    await audit.record(
        c.db,
        c.keys,
        action="rule.applied",
        user_id=ctx.user.id,
        entity="rules",
        entity_id=rule.id,
        ip=c.ip,
        detail={"rule_id": f"user.{rule.id}", "relabelled": changed},
    )
    return changed


@transactions.patch("/{transaction_id}", response_model=TransactionResult)
async def change_transaction(
    transaction_id: uuid.UUID, body: TransactionPatch, p: CurrentPrincipal, c: Context
) -> TransactionResult:
    txn = await _own(c, p.user.id, transaction_id)
    await matching.lock_user(c.db, p.user.id)
    await c.db.refresh(txn)
    ctx = await service.load_context(c.db, c.keys, p.user)
    detail: dict[str, Any] = {"fields": sorted(body.model_fields_set)}
    chosen: tuple[uuid.UUID, str] | None = None
    if body.category is not None:
        chosen = _leaf(ctx.index, body.category)
        txn.category_id, txn.flow_type = chosen
        txn.subcategory_id = None
        txn.rule_id, txn.label_source, txn.confidence = USER_MANUAL, "user", Decimal(1)
        txn.status = "confirmed"
    if body.confirm:
        if txn.category_id is None:
            raise _bad("Choose a category before confirming")
        txn.status = "confirmed"
    if body.excluded is not None:
        txn.status = (
            "excluded"
            if body.excluded
            else ("confirmed" if txn.rule_id == USER_MANUAL else "needs_review")
        )
    if "notes" in body.model_fields_set:
        key = auth_service.data_key(c.keys, p.user)
        txn.notes_enc = (
            encrypt(key, body.notes, column="transactions.notes_enc") if body.notes else None
        )
    rule_id: uuid.UUID | None = None
    relabelled = 0
    if body.create_rule:
        if chosen is None or txn.counterparty_id is None:
            raise _bad("A rule needs a category and a payee")
        party = await c.db.get_one(Counterparty, txn.counterparty_id)
        key_name = ctx.index.by_id[chosen[0]][0]
        rule = await _make_rule(c, ctx, txn, chosen[0], chosen[1], key_name,
                                _party_rule(party, txn), 100)  # fmt: skip
        ctx = await service.load_context(c.db, c.keys, p.user)
        relabelled = await _reapply(c, ctx, rule, key_name, chosen[1])
        rule_id = rule.id
        detail["rule"] = str(rule.id)
    await _audit(c, p.user.id, "transaction.changed", txn, detail)
    await c.db.commit()
    return TransactionResult(
        transaction=(await _out(c, p.user.id, [txn]))[0], rule_id=rule_id, relabelled=relabelled
    )


# ---------------------------------------------------------------- rules


def _rule_out(r: Rule, index: service.CategoryIndex) -> RuleOut:
    return RuleOut(
        id=r.id,
        conditions=r.conditions,
        category=index.by_id.get(uuid.UUID(r.action["category_id"]), ("", ""))[0],
        priority=r.priority,
        active=r.active,
        hits=r.hits,
        created_at=r.created_at,
    )


def _checked(conditions: dict[str, Any]) -> dict[str, Any]:
    try:
        check_user_conditions(conditions)
    except ConditionError as exc:
        raise _bad(str(exc)) from None
    return conditions


async def _own_rule(c: Context, user_id: uuid.UUID, rule_id: uuid.UUID) -> Rule:
    rule = await c.db.scalar(select(Rule).where(Rule.id == rule_id, Rule.user_id == user_id))
    if rule is None:
        raise HTTPException(404, "Rule not found")
    return rule


@rules.get("", response_model=RulePage)
async def list_rules(p: CurrentPrincipal, c: Context) -> RulePage:
    index = await service.load_categories(c.db, p.user.id)
    rows = await c.db.scalars(
        select(Rule)
        .where(Rule.user_id == p.user.id)
        .order_by(Rule.priority, Rule.id)
        .limit(MAX_USER_RULES)
    )
    return RulePage(items=[_rule_out(r, index) for r in rows])


@rules.post("", response_model=RuleCreated, status_code=201)
async def add_rule(body: RuleIn, p: CurrentPrincipal, c: Context) -> RuleCreated:
    conditions = _checked(body.conditions)
    await matching.lock_user(c.db, p.user.id)
    ctx = await service.load_context(c.db, c.keys, p.user)
    category_id, flow = _leaf(ctx.index, body.category)
    key = ctx.index.by_id[category_id][0]
    rule = await _make_rule(c, ctx, None, category_id, flow, key, conditions, body.priority)  # type: ignore[arg-type]
    relabelled = 0
    if body.apply:
        ctx = await service.load_context(c.db, c.keys, p.user)
        relabelled = await _reapply(c, ctx, rule, key, flow)
    await c.db.commit()
    return RuleCreated(rule=_rule_out(rule, ctx.index), relabelled=relabelled)


@rules.patch("/{rule_id}", response_model=RuleOut)
async def change_rule(
    rule_id: uuid.UUID, body: RulePatch, p: CurrentPrincipal, c: Context
) -> RuleOut:
    rule = await _own_rule(c, p.user.id, rule_id)
    index = await service.load_categories(c.db, p.user.id)
    if body.conditions is not None:
        rule.conditions = _checked(body.conditions)
    if body.category is not None:
        category_id, flow = _leaf(index, body.category)
        rule.action = {"flow_type": flow, "category_id": str(category_id)}
    if body.priority is not None:
        rule.priority = body.priority
    if body.active is not None:
        rule.active = body.active
    await audit.record(
        c.db, c.keys, action="rule.changed", user_id=p.user.id, entity="rules",
        entity_id=rule.id, ip=c.ip, detail={"fields": sorted(body.model_fields_set)},
    )  # fmt: skip
    await c.db.commit()
    return _rule_out(rule, index)


@rules.delete("/{rule_id}", status_code=204)
async def delete_rule(rule_id: uuid.UUID, p: CurrentPrincipal, c: Context) -> None:
    rule = await _own_rule(c, p.user.id, rule_id)
    await c.db.delete(rule)
    await audit.record(
        c.db, c.keys, action="rule.deleted", user_id=p.user.id, entity="rules",
        entity_id=rule_id, ip=c.ip,
    )  # fmt: skip
    await c.db.commit()


async def _preview(
    c: Context, p: CurrentPrincipal, conditions: dict[str, Any], category: str
) -> Preview:
    _checked(conditions)
    ctx = await service.load_context(c.db, c.keys, p.user)
    category_id, flow = _leaf(ctx.index, category)
    rule = EngineRule("preview", "user", 1, conditions, flow, ctx.index.by_id[category_id][0])
    matches: list[Transaction] = []
    total = 0
    last: tuple[datetime, uuid.UUID] | None = None
    while True:
        query = (
            select(Transaction)
            .where(Transaction.user_id == p.user.id)
            .order_by(Transaction.occurred_at.desc(), Transaction.id.desc())
            .limit(service.BATCH)
        )
        if last is not None:
            query = query.where(tuple_(Transaction.occurred_at, Transaction.id) < tuple_(*last))
        rows = list(await c.db.scalars(query))
        if not rows:
            break
        for txn in rows:
            view, _ = await service.view_of(c.db, ctx, txn)
            if evaluate(rule.conditions, ctx.engine.facts(view)):
                total += 1
                if len(matches) < PREVIEW_SAMPLE:
                    matches.append(txn)
        last = (rows[-1].occurred_at, rows[-1].id)
    return Preview(matches=total, sample=await _out(c, p.user.id, matches))


@rules.post("/preview", response_model=Preview)
async def preview_new_rule(body: PreviewIn, p: CurrentPrincipal, c: Context) -> Preview:
    return await _preview(c, p, body.conditions, body.category)


@rules.post("/{rule_id}/preview", response_model=Preview)
async def preview_rule(rule_id: uuid.UUID, p: CurrentPrincipal, c: Context) -> Preview:
    rule = await _own_rule(c, p.user.id, rule_id)
    index = await service.load_categories(c.db, p.user.id)
    return await _preview(c, p, rule.conditions, _rule_out(rule, index).category)


__all__ = ["Label", "aliased", "date", "label_one", "review", "rules", "transactions"]
