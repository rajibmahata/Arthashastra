"""classify, validate and retrain_model: labels transactions, checks them, learns from the owner.

- classify: layers 1 to 5, then the learned model, then (only with LLM_ENABLED and a key) the
  LLM. A label of the user is never changed. Confidence below 0.80 means needs_review.
- validate: V1 balance continuity and V7 unusual spend. Alerts only, it never changes data.
- retrain_model: weekly, per user, when at least 20 new confirmed labels exist.
"""

from __future__ import annotations

import statistics
import uuid
from datetime import timedelta
from itertools import pairwise

import structlog
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from arthashastra.agents import alerts, matching
from arthashastra.agents.app import app
from arthashastra.agents.runtime import agent_task, enqueue, keys, session_scope
from arthashastra.classify import llm, ml, service
from arthashastra.classify.engine import Label
from arthashastra.classify.normalise import normalise
from arthashastra.config import get_settings
from arthashastra.db.models import Counterparty, LlmUsage, MlModel, Transaction, User
from arthashastra.security import audit, auth_service
from arthashastra.security.crypto import decrypt

log = structlog.get_logger()

BALANCE_GAP = "balance_gap"
UNUSUAL_SPEND = "unusual_spend"
UNUSUAL_FACTOR = 3
UNUSUAL_MIN_HISTORY = 5
GAP_WINDOW = 1000
RETRAIN_MIN_NEW = 20


def _llm_client() -> llm.Client | None:
    s = get_settings()
    if not s.llm_enabled or s.openai_api_key is None:
        return None
    return llm.OpenAiClient(s.openai_api_key.get_secret_value())


async def _ask_llm(
    db: AsyncSession, ctx: service.Context, txn: Transaction, client: llm.Client
) -> Label | None:
    view, _ = await service.view_of(db, ctx, txn)
    if view.counterparty_kind == "person" or not view.counterparty:
        return None  # a person is never sent out
    categories = sorted(
        k for k, (_, flow) in ctx.index.by_key.items() if "." in k and flow != "own_move"
    )
    found = await llm.classify(
        client,
        match_text=view.counterparty,
        mode=txn.mode,
        direction=txn.direction,
        amount_paise=txn.amount_paise,
        categories=categories,
    )
    if found is None:
        return None
    db.add(
        LlmUsage(
            user_id=ctx.user.id,
            purpose="classify",
            input_tokens=found.input_tokens,
            output_tokens=found.output_tokens,
            cost_micro_usd=found.cost_micro_usd,
        )
    )
    target = ctx.index.resolve(found.category_key)
    if target is None:
        return None
    return Label(target[1], found.category_key, found.confidence, "llm.gpt-5-nano", "llm")


async def label_one(db: AsyncSession, ctx: service.Context, txn: Transaction) -> bool:
    """Classify and audit. True when the transaction changed."""
    if not service.relabellable(txn):
        return False
    view, name = await service.view_of(db, ctx, txn)
    label = service.decide(ctx, view, name, txn)
    if label is None and (client := _llm_client()) is not None:
        label = await _ask_llm(db, ctx, txn, client)
    changed = service.apply_label(ctx, txn, label)
    if changed:
        await audit.record(
            db,
            ctx.keys,
            action="transaction.labelled",
            user_id=ctx.user.id,
            actor="agent:classify",
            entity="transactions",
            entity_id=txn.id,
            detail={
                "rule_id": txn.rule_id,
                "source": txn.label_source,
                "status": txn.status,
                "category_id": str(txn.category_id) if txn.category_id else None,
            },
        )
    return changed


@agent_task("classify", queue="pipeline", entity_arg="transaction_id")
async def classify(transaction_id: str) -> None:
    async with session_scope() as db:
        txn = await db.get(Transaction, uuid.UUID(transaction_id))
        if txn is None:
            return
        await matching.lock_user(db, txn.user_id)
        await db.refresh(txn)
        user = await db.get(User, txn.user_id)
        if user is None:
            return
        ctx = await service.load_context(db, keys(), user)
        if await label_one(db, ctx, txn):
            await enqueue(db, validate, [txn.id])


# ---------------------------------------------------------------- validation


async def balance_gaps(db: AsyncSession, account_id: uuid.UUID) -> list[tuple[Transaction, int]]:
    """(transaction after the gap, size of the gap in paise) for the latest transactions."""
    rows = list(
        await db.scalars(
            select(Transaction)
            .where(
                Transaction.account_id == account_id, Transaction.balance_after_paise.isnot(None)
            )
            .order_by(Transaction.occurred_at.desc(), Transaction.id.desc())
            .limit(GAP_WINDOW)
        )
    )
    rows.reverse()
    out = []
    for prev, cur in pairwise(rows):
        if prev.balance_after_paise is None or cur.balance_after_paise is None:
            continue
        step = cur.amount_paise if cur.direction == "credit" else -cur.amount_paise
        gap = cur.balance_after_paise - (prev.balance_after_paise + step)
        if gap:
            out.append((cur, gap))
    return out


async def unusual(db: AsyncSession, txn: Transaction) -> bool:
    if txn.direction != "debit" or txn.flow_type != "spending" or txn.category_id is None:
        return False
    amounts = list(
        await db.scalars(
            select(Transaction.amount_paise).where(
                Transaction.user_id == txn.user_id,
                Transaction.category_id == txn.category_id,
                Transaction.direction == "debit",
                Transaction.id != txn.id,
                Transaction.occurred_at >= txn.occurred_at - timedelta(days=90),
                Transaction.occurred_at < txn.occurred_at,
            )
        )
    )
    if len(amounts) < UNUSUAL_MIN_HISTORY:
        return False
    return txn.amount_paise > UNUSUAL_FACTOR * statistics.median(amounts)


async def validate_transaction(db: AsyncSession, txn: Transaction) -> None:
    if txn.account_id is not None:
        for after, gap in await balance_gaps(db, txn.account_id):
            await alerts.raise_alert(
                db,
                user_id=txn.user_id,
                kind=BALANCE_GAP,
                ref_table="accounts",
                ref_id=txn.account_id,
                due_at=alerts.ist_day(after.occurred_at),
                payload={"account_id": str(txn.account_id), "transaction_id": str(after.id),
                         "gap_paise": gap},
            )  # fmt: skip
    if await unusual(db, txn):
        await alerts.raise_alert(
            db,
            user_id=txn.user_id,
            kind=UNUSUAL_SPEND,
            ref_table="transactions",
            ref_id=txn.id,
            due_at=alerts.ist_day(txn.occurred_at),
            payload={"transaction_id": str(txn.id), "amount_paise": txn.amount_paise},
        )


@agent_task("validate", queue="pipeline", entity_arg="transaction_id")
async def validate(transaction_id: str) -> None:
    async with session_scope() as db:
        txn = await db.get(Transaction, uuid.UUID(transaction_id))
        if txn is not None:
            await validate_transaction(db, txn)


# ---------------------------------------------------------------- learning


async def training_samples(db: AsyncSession, ctx: service.Context) -> list[ml.Sample]:
    rows = await db.scalars(
        select(Transaction).where(
            Transaction.user_id == ctx.user.id,
            Transaction.category_id.isnot(None),
            (Transaction.rule_id == service.USER_MANUAL) | (Transaction.status == "confirmed"),
        )
    )
    data_key = auth_service.data_key(ctx.keys, ctx.user)
    samples = []
    for t in rows:
        if t.category_id is None or t.category_id not in ctx.index.by_id:
            continue
        name = ""
        if t.counterparty_id is not None:
            party = await db.get(Counterparty, t.counterparty_id)
            if party is not None:
                name = decrypt(data_key, party.name_enc, column="counterparties.name_enc")
        samples.append(
            ml.Sample(
                normalise(name).name,
                tuple(t.codes or ()),
                t.mode,
                t.direction,
                t.amount_paise,
                ctx.index.by_id[t.category_id][0],
            )
        )
    return samples


async def retrain_user(db: AsyncSession, user: User) -> bool:
    ctx = await service.load_context(db, keys(), user)
    samples = await training_samples(db, ctx)
    known = ctx.model.labels if ctx.model else 0
    if len(samples) - known < RETRAIN_MIN_NEW:
        return False
    model = ml.train(samples)
    if model is None:
        return False
    db.add(
        MlModel(
            user_id=user.id,
            version=ctx.model_version + 1,
            blob_enc=service.seal_model(ctx.keys, user, model),
            labels=model.labels,
            accuracy=round(model.accuracy, 3),
        )
    )
    return True


@app.periodic(cron="0 2 * * 0", tzinfo="Asia/Kolkata")
@agent_task("retrain_model", queue="periodic", queueing_lock="retrain_model")
async def retrain_model(timestamp: int) -> None:
    async with session_scope() as db:
        trained = 0
        for user in list(await db.scalars(select(User))):
            trained += await retrain_user(db, user)
    log.info("retrain_done", models=trained)


async def count_models(db: AsyncSession, user_id: uuid.UUID) -> int:
    return int(await db.scalar(select(func.count()).where(MlModel.user_id == user_id)) or 0)
