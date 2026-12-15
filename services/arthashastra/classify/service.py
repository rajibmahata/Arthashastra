"""The database side of classification: loads rules and the directory, builds the view of a
transaction, stores the label with its provenance, and re-applies a rule to history.

The engine itself (``engine.py``) never touches the database.
"""

from __future__ import annotations

import base64
import re
import uuid
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import or_, select, tuple_, update
from sqlalchemy.ext.asyncio import AsyncSession

from arthashastra.classify import ml
from arthashastra.classify.engine import (
    AUTO_THRESHOLD,
    BANK_KINDS,
    Directory,
    DirEntry,
    Engine,
    EngineRule,
    Label,
    TxnView,
    evaluate,
)
from arthashastra.classify.engine import Facts as _Facts
from arthashastra.classify.normalise import normalise
from arthashastra.db.models import (
    Account,
    Category,
    Counterparty,
    MerchantDirectory,
    MlModel,
    PaymentId,
    Rule,
    Transaction,
    User,
)
from arthashastra.security import auth_service
from arthashastra.security.crypto import Keys, decrypt, encrypt

IST = ZoneInfo("Asia/Kolkata")
BATCH = 500
ML_MIN_CONFIDENCE = 0.5  # below this the model does not even propose a label
_LAST4 = re.compile(r"(?<!\d)(\d{4})(?!\d)")
_TOKEN = re.compile(r"[^\s/]+")
LOCKED_STATUSES = ("confirmed", "excluded")
USER_MANUAL = "user.manual"  # a label the owner set by hand: final


@dataclass(frozen=True)
class CategoryIndex:
    by_key: dict[str, tuple[uuid.UUID, str]]  # key -> (id, flow_type)
    by_id: dict[uuid.UUID, tuple[str, str]]  # id -> (key, flow_type)
    parent: dict[uuid.UUID, uuid.UUID | None]

    def resolve(self, key: str) -> tuple[uuid.UUID, str] | None:
        return self.by_key.get(key)


async def load_categories(db: AsyncSession, user_id: uuid.UUID) -> CategoryIndex:
    rows = await db.execute(
        select(Category.id, Category.key, Category.flow_type, Category.parent_id).where(
            Category.active, or_(Category.user_id.is_(None), Category.user_id == user_id)
        )
    )
    by_key: dict[str, tuple[uuid.UUID, str]] = {}
    by_id: dict[uuid.UUID, tuple[str, str]] = {}
    parent: dict[uuid.UUID, uuid.UUID | None] = {}
    for cid, key, flow, parent_id in rows:
        name = key or str(cid)  # a category of the user has no key: its id is its key
        by_key[name] = (cid, flow)
        by_id[cid] = (name, flow)
        parent[cid] = parent_id
    return CategoryIndex(by_key, by_id, parent)


async def load_engine(db: AsyncSession, user_id: uuid.UUID, index: CategoryIndex) -> Engine:
    rules: list[EngineRule] = []
    stored = await db.scalars(
        select(Rule).where(Rule.active, or_(Rule.user_id.is_(None), Rule.user_id == user_id))
    )
    for r in stored:
        action = r.action
        target = index.by_id.get(uuid.UUID(action["category_id"]))
        if target is None:
            continue  # the category was deactivated: the rule stays but does not apply
        rules.append(
            EngineRule(
                r.key or f"user.{r.id}", r.layer, r.priority, r.conditions, target[1], target[0]
            )
        )
    entries = []
    rows = await db.execute(
        select(MerchantDirectory, Category.key)
        .outerjoin(Category, Category.id == MerchantDirectory.category_id)
        .where(MerchantDirectory.active, MerchantDirectory.user_id.is_(None))
    )
    for m, category_key in rows:
        entries.append(
            DirEntry(m.key or str(m.id), m.pattern, m.normalized_name, m.kind, category_key)
        )
    return Engine(rules, Directory(entries))


@dataclass
class Context:
    """Everything one run needs, loaded once per batch."""

    user: User
    keys: Keys
    engine: Engine
    index: CategoryIndex
    own_ids: dict[bytes, str]  # value_hmac -> kind of own payment IDs
    institutions: dict[uuid.UUID, str]  # account id -> upper case institution
    model: ml.Trained | None
    model_version: int


async def load_context(db: AsyncSession, keys: Keys, user: User) -> Context:
    index = await load_categories(db, user.id)
    own = {
        h: k
        for h, k in await db.execute(
            select(PaymentId.value_hmac, PaymentId.kind).where(PaymentId.user_id == user.id)
        )
    }
    institutions = {
        a: i.upper()
        for a, i in await db.execute(
            select(Account.id, Account.institution).where(Account.user_id == user.id)
        )
    }
    model, version = await load_model(db, keys, user)
    return Context(user, keys, await load_engine(db, user.id, index), index, own, institutions,
                   model, version)  # fmt: skip


async def load_model(db: AsyncSession, keys: Keys, user: User) -> tuple[ml.Trained | None, int]:
    row = await db.scalar(
        select(MlModel).where(MlModel.user_id == user.id).order_by(MlModel.version.desc()).limit(1)
    )
    if row is None:
        return None, 0
    text = decrypt(auth_service.data_key(keys, user), row.blob_enc, column="ml_models.blob_enc")
    return ml.load(base64.b64decode(text)), row.version


def seal_model(keys: Keys, user: User, model: ml.Trained) -> bytes:
    text = base64.b64encode(ml.dump(model)).decode()
    return encrypt(auth_service.data_key(keys, user), text, column="ml_models.blob_enc")


# ---------------------------------------------------------------- the view of a transaction


def own_payment_kind(ctx: Context, name: str | None) -> str | None:
    """card, wallet or upi when the payee is an own payment ID (never the instrument paid with)."""
    if not name:
        return None
    lowered = name.strip().lower()
    candidates = {lowered, *(t.lower() for t in _TOKEN.findall(name))}
    candidates.update(m.group(1) for m in _LAST4.finditer(lowered) if "@" not in lowered)
    for value in candidates:
        kind = ctx.own_ids.get(ctx.keys.search_key(value, purpose="payment_ids.value"))
        if kind is not None:
            return kind
    return None


async def view_of(db: AsyncSession, ctx: Context, txn: Transaction) -> tuple[TxnView, str]:
    """The rule view and the normalised counterparty name (for the learned model)."""
    name = None
    party: Counterparty | None = None
    if txn.counterparty_id is not None:
        party = await db.get(Counterparty, txn.counterparty_id)
        if party is not None:
            name = decrypt(
                auth_service.data_key(ctx.keys, ctx.user),
                party.name_enc,
                column="counterparties.name_enc",
            )
    n = normalise(name or "")
    codes = " ".join(txn.codes or ())
    institution = ctx.institutions.get(txn.account_id, "") if txn.account_id else ""
    entry = ctx.engine.directory.match(n.match_text)
    own_bank = (name is None and txn.mode in ("other", "internal")) or (
        entry is not None
        and entry.kind in BANK_KINDS
        and bool(institution)
        and institution.split()[0] in entry.name.upper()
    )
    view = TxnView(
        direction=txn.direction,
        amount_paise=txn.amount_paise,
        mode=txn.mode,
        text=f"{n.match_text} {codes}".strip(),
        counterparty=n.match_text,
        counterparty_hmac=party.name_hmac.hex() if party else "",
        counterparty_kind=party.kind if party else None,
        own_payment_id_kind=own_payment_kind(ctx, name),
        counterparty_is_own_bank=own_bank,
        day_of_month=txn.occurred_at.astimezone(IST).day,
    )
    return view, n.name


# ---------------------------------------------------------------- labelling


def decide(ctx: Context, view: TxnView, name: str, txn: Transaction) -> Label | None:
    """Layers 1 to 5, then the learned model. The LLM layer is added by the caller."""
    found = ctx.engine.classify(view)
    if found is not None:
        return found
    if ctx.model is None:
        return None
    guess = ctx.model.predict(
        name, tuple(txn.codes or ()), txn.mode, txn.direction, txn.amount_paise
    )
    if guess is None or guess[1] < ML_MIN_CONFIDENCE:
        return None
    category_key, probability = guess
    target = ctx.index.resolve(category_key)
    if target is None or target[1] == "own_move":
        return None  # the model never decides an own move: those are exact (docs/06)
    return Label(target[1], category_key, round(probability, 3), f"ml.v{ctx.model_version}", "ml")


def apply_label(ctx: Context, txn: Transaction, label: Label | None) -> bool:
    """Writes the label and the status. Returns True when anything changed."""
    before = (txn.category_id, txn.rule_id, txn.status, txn.confidence)
    if label is None:
        txn.flow_type = txn.category_id = txn.subcategory_id = None
        txn.rule_id = txn.confidence = txn.label_source = None
        txn.status = "needs_review"
    else:
        target = ctx.index.resolve(label.category_key)
        if target is None:
            return apply_label(ctx, txn, None)
        txn.category_id, txn.flow_type = target
        txn.subcategory_id = None
        txn.rule_id = label.rule_id
        txn.confidence = Decimal(str(label.confidence))
        txn.label_source = label.source
        txn.status = "auto" if label.confidence >= AUTO_THRESHOLD else "needs_review"
    return before != (txn.category_id, txn.rule_id, txn.status, txn.confidence)


def relabellable(txn: Transaction) -> bool:
    """A label the user set or confirmed is never touched by a rule (plan M6 D5)."""
    return txn.rule_id != USER_MANUAL and txn.status not in LOCKED_STATUSES


async def classify_transaction(db: AsyncSession, ctx: Context, txn: Transaction) -> bool:
    if not relabellable(txn):
        return False
    view, name = await view_of(db, ctx, txn)
    return apply_label(ctx, txn, decide(ctx, view, name, txn))


async def reapply_rule(db: AsyncSession, ctx: Context, rule: EngineRule, rule_id: uuid.UUID) -> int:
    """Applies one new user rule to history, 500 rows at a time. Returns the rows changed."""
    changed = 0
    last: tuple[datetime, uuid.UUID] | None = None
    while True:
        query = (
            select(Transaction)
            .where(
                Transaction.user_id == ctx.user.id,
                Transaction.status.notin_(LOCKED_STATUSES),
                or_(Transaction.rule_id.is_(None), Transaction.rule_id != USER_MANUAL),
            )
            .order_by(Transaction.occurred_at, Transaction.id)
            .limit(BATCH)
        )
        if last is not None:
            query = query.where(tuple_(Transaction.occurred_at, Transaction.id) > tuple_(*last))
        rows = list(await db.scalars(query))
        if not rows:
            return changed
        for txn in rows:
            view, _ = await view_of(db, ctx, txn)
            if evaluate(rule.conditions, _facts(ctx, view)):
                label = Label(rule.flow_type, rule.category_key, 1.0, rule.rule_id, "user")
                changed += apply_label(ctx, txn, label)
        await db.flush()
        last = (rows[-1].occurred_at, rows[-1].id)


def _facts(ctx: Context, view: TxnView) -> _Facts:
    return ctx.engine.facts(view)


async def bump_hits(db: AsyncSession, rule_key: str, user_id: uuid.UUID, by: int) -> None:
    if rule_key.startswith("user.") and by:
        await db.execute(
            update(Rule)
            .where(Rule.id == uuid.UUID(rule_key[5:]), Rule.user_id == user_id)
            .values(hits=Rule.hits + by)
        )
