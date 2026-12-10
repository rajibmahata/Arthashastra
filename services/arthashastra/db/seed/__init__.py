"""System seed data: categories, merchant directory and system rules (docs/06).

Rules of the loader:
- Rows have a permanent key and an id derived from it, so a re-run changes nothing.
- An entry removed from a file is deactivated, never deleted (transactions may point at it).
- Only system rows (user_id NULL) are read or written; user rows are never touched.
- One transaction under an advisory lock, so concurrent starts queue up instead of clashing.
"""

from __future__ import annotations

import hashlib
import re
import uuid
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import yaml
from sqlalchemy import Connection, create_engine, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.pool import NullPool

from arthashastra.config import Settings
from arthashastra.db.models import (
    DIRECTIONS,
    FLOW_TYPES,
    MODES,
    PARTY_KINDS,
    PAYMENT_ID_KINDS,
    RULE_LAYERS,
    Category,
    MerchantDirectory,
    Rule,
)

__all__ = [
    "FIELDS",
    "FLOW_TYPES",
    "OPERATORS",
    "PARTY_KINDS",
    "SeedData",
    "SeedError",
    "SeedResult",
    "apply_seeds",
    "fixed_id",
    "load_seed_files",
    "validate",
]

SEED_DIR = Path(__file__).parent
# Condition operators of docs/06, in the order listed there.
OPERATORS = (
    "eq",
    "in",
    "contains_any",
    "regex",
    "amount_between",
    "direction",
    "mode_in",
    "counterparty_kind_in",
    "day_of_month_between",
    "same_amount_as_series",
)
# Fields the field operators (eq, in, contains_any, regex) may read. The M6 engine supplies them.
FIELDS = (
    "text",
    "own_payment_id_kind",
    "counterparty_is_own_bank",
    "directory_match",
    "directory_category",
)
_FIELD_OPERATORS = ("eq", "in", "contains_any", "regex")
# Banks and NBFCs only tell the rules what the payee is.
_KINDS_WITHOUT_CATEGORY = ("bank", "nbfc")
# A pattern that short matches inside other names.
_MIN_PATTERN = 4
# IFSC bank codes sit in every IFSC and many narrations of that bank, whoever is paid.
_IFSC_PREFIXES = frozenset(
    "SBIN HDFC ICIC UTIB KKBK INDB YESB IDFB FDRL RATN PUNB BARB CNRB UBIN BKID IDIB IBKL "
    "AUBL BDBL SCBL HSBC CITI AIRP PYTM IPOS FINO MAHB CBIN IOBA UCBA PSIB DBSS SIBL KARB "
    "KVBL CIUB TMBL DCBL JAKA ESFB UJVN".split()
)
_LOCK_ID = 0x41525448_53454544  # advisory lock key for seeding
_ID_EPOCH_MS = int(datetime(2026, 12, 10, tzinfo=UTC).timestamp() * 1000)


class SeedError(ValueError):
    """A seed file is inconsistent. Nothing is written."""


@dataclass(frozen=True)
class CategorySeed:
    key: str
    parent: str | None
    level: int
    name: str
    flow_type: str
    sort: int


@dataclass(frozen=True)
class MerchantSeed:
    key: str
    pattern: str
    name: str
    category: str | None
    kind: str
    # no label: the row only names the payee kind or stops a shorter pattern
    kind_only: bool = False


@dataclass(frozen=True)
class RuleSeed:
    key: str
    layer: str
    priority: int
    conditions: dict[str, Any]
    flow_type: str
    category: str


@dataclass(frozen=True)
class SeedData:
    categories: tuple[CategorySeed, ...]
    categories_version: int
    merchants: tuple[MerchantSeed, ...]
    merchants_version: int
    rules: tuple[RuleSeed, ...]
    rules_version: int


@dataclass(frozen=True)
class SeedResult:
    """Rows inserted, updated or deactivated, and the number of entries in the files."""

    changed: int
    categories: int
    merchants: int
    rules: int


def fixed_id(table: str, key: str) -> uuid.UUID:
    """A permanent UUID v7 for a seed row: fixed timestamp, the rest from a hash of the key."""
    digest = hashlib.sha256(f"{table}:{key}".encode()).digest()
    value = (_ID_EPOCH_MS << 80) | int.from_bytes(digest[:10], "big")
    value = (value & ~(0xF << 76)) | (0x7 << 76)  # version 7
    value = (value & ~(0x3 << 62)) | (0x2 << 62)  # RFC 4122 variant
    return uuid.UUID(int=value)


# ---------------------------------------------------------------- files


def _read(name: str) -> dict[str, Any]:
    data = yaml.safe_load((SEED_DIR / name).read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not isinstance(data.get("version"), int):
        raise SeedError(f"{name} needs an integer version")
    return data


def _slug(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", value.lower()).strip("_")


def _categories(doc: dict[str, Any]) -> tuple[CategorySeed, ...]:
    out: list[CategorySeed] = []
    for position, flow in enumerate(doc["flows"]):
        key = flow["key"]
        out.append(CategorySeed(key, None, 1, flow["name"], key, position))
        out.extend(
            CategorySeed(f"{key}.{sub}", key, 2, name, key, n)
            for n, (sub, name) in enumerate(flow["categories"])
        )
    return tuple(out)


def _merchants(doc: dict[str, Any]) -> tuple[MerchantSeed, ...]:
    return tuple(
        MerchantSeed(
            _slug(pattern),
            pattern,
            name,
            group.get("category"),
            group["kind"],
            bool(group.get("kind_only", False)),
        )
        for group in doc["groups"]
        for name, patterns in group["entries"].items()
        for pattern in patterns
    )


def _rules(doc: dict[str, Any]) -> tuple[RuleSeed, ...]:
    return tuple(
        RuleSeed(
            r["key"],
            r["layer"],
            r["priority"],
            {"all": r["all"]},
            r["flow_type"],
            r["category"],
        )
        for r in doc["rules"]
    )


def load_seed_files() -> SeedData:
    categories = _read("categories.yaml")
    merchants = _read("merchant_directory.yaml")
    rules = _read("rules.yaml")
    data = SeedData(
        categories=_categories(categories),
        categories_version=categories["version"],
        merchants=_merchants(merchants),
        merchants_version=merchants["version"],
        rules=_rules(rules),
        rules_version=rules["version"],
    )
    validate(data)
    return data


# ---------------------------------------------------------------- validation


def _require(ok: bool, message: str) -> None:
    if not ok:
        raise SeedError(message)


def _unique(values: Iterable[str], what: str) -> None:
    seen: set[str] = set()
    for value in values:
        _require(value not in seen, f"duplicate {what}: {value}")
        seen.add(value)


def _subset(value: Any, allowed: Sequence[str]) -> bool:
    return isinstance(value, list) and bool(value) and set(value) <= set(allowed)


def _bounds(value: Any) -> bool:
    return (
        isinstance(value, list)
        and len(value) == 2
        and all(type(v) is int for v in value)
        and value[0] <= value[1]
    )


def _check_condition(rule: str, node: Any, categories: Iterable[str]) -> None:
    _require(isinstance(node, dict), f"{rule}: a condition must be a mapping")
    if "not" in node:
        _require(set(node) == {"not"}, f"{rule}: bad not group")
        _check_condition(rule, node["not"], categories)
        return
    for group in ("all", "any"):
        if group in node:
            _require(set(node) == {group} and bool(node[group]), f"{rule}: bad {group} group")
            for child in node[group]:
                _check_condition(rule, child, categories)
            return
    op, value = node.get("op"), node.get("value")
    _require(op in OPERATORS, f"{rule}: unknown operator {op}")
    _require("value" in node, f"{rule}: {op} needs a value")
    if op in _FIELD_OPERATORS:
        _require(node.get("field") in FIELDS, f"{rule}: unknown field for {op}")
    checks = {
        "direction": lambda: value in DIRECTIONS,
        "mode_in": lambda: _subset(value, MODES),
        "counterparty_kind_in": lambda: _subset(value, PARTY_KINDS),
        "amount_between": lambda: _bounds(value),
        "day_of_month_between": lambda: _bounds(value),
        "regex": lambda: isinstance(value, str) and bool(re.compile(value)),
    }
    if op in checks:
        _require(checks[op](), f"{rule}: bad value for {op}")
    if node.get("field") == "own_payment_id_kind":
        _require(value in PAYMENT_ID_KINDS, f"{rule}: unknown payment id kind")
    if node.get("field") == "directory_category":
        _require(value in categories, f"{rule}: unknown directory category")


def validate(data: SeedData) -> None:
    _unique((c.key for c in data.categories), "category key")
    categories = {c.key: c for c in data.categories}
    for c in data.categories:
        _require(c.flow_type in FLOW_TYPES, f"{c.key}: unknown flow type")
        _require(c.level == 1 or c.parent in categories, f"{c.key}: unknown parent")

    _unique((m.key for m in data.merchants), "merchant key")
    _unique((m.pattern for m in data.merchants), "merchant pattern")
    for m in data.merchants:
        _require(m.kind in PARTY_KINDS, f"{m.key}: unknown kind")
        _require(
            m.pattern == " ".join(m.pattern.upper().split()), f"{m.key}: pattern not normalised"
        )
        _require(len(m.pattern) >= _MIN_PATTERN, f"{m.key}: pattern too short")
        _require(m.pattern not in _IFSC_PREFIXES, f"{m.key}: pattern is an IFSC bank code")
        if m.category is None:
            _require(m.kind_only or m.kind in _KINDS_WITHOUT_CATEGORY, f"{m.key}: needs a category")
        else:
            _require(m.category in categories, f"{m.key}: unknown category {m.category}")

    _unique((r.key for r in data.rules), "rule key")
    # one order only: no two rules of a layer share a priority
    _unique((f"{r.layer} {r.priority}" for r in data.rules), "layer and priority")
    for r in data.rules:
        _require(r.layer in RULE_LAYERS, f"{r.key}: unknown layer")
        target = categories.get(r.category)
        _require(
            target is not None and target.flow_type == r.flow_type,
            f"{r.key}: category {r.category} is not a {r.flow_type} category",
        )
        _check_condition(r.key, r.conditions, categories)


# ---------------------------------------------------------------- database


def _upsert(
    conn: Connection,
    model: type[Category | MerchantDirectory | Rule],
    rows: Sequence[dict[str, Any]],
) -> int:
    """One statement: insert, or update only what differs. Returns the rows written."""
    if not rows:
        return 0
    table = model.__table__
    stmt = insert(model).values(list(rows))
    mutable = [c for c in rows[0] if c not in ("id", "key")]
    stmt = stmt.on_conflict_do_update(
        index_elements=["key"],
        set_={**{c: stmt.excluded[c] for c in mutable}, "updated_at": func.now()},
        where=or_(*(table.c[c].is_distinct_from(stmt.excluded[c]) for c in mutable)),
    )
    # RETURNING gives a row only when something was written
    return len(conn.execute(stmt.returning(table.c.id)).all())


def _deactivate_missing(
    conn: Connection,
    model: type[Category | MerchantDirectory | Rule],
    keys: Sequence[str],
) -> int:
    stmt = (
        update(model)
        .where(model.user_id.is_(None), model.active, model.key.not_in(keys))
        .values(active=False, updated_at=func.now())
        .returning(model.id)
    )
    return len(conn.execute(stmt).all())


def _write(conn: Connection, data: SeedData) -> int:
    changed = 0
    category_ids = {c.key: fixed_id("categories", c.key) for c in data.categories}
    for level in sorted({c.level for c in data.categories}):  # parents first
        changed += _upsert(
            conn,
            Category,
            [
                {
                    "id": category_ids[c.key],
                    "key": c.key,
                    "parent_id": category_ids[c.parent] if c.parent else None,
                    "level": c.level,
                    "name": c.name,
                    "flow_type": c.flow_type,
                    "is_system": True,
                    "sort": c.sort,
                    "active": True,
                    "seed_version": data.categories_version,
                }
                for c in data.categories
                if c.level == level
            ],
        )
    changed += _deactivate_missing(conn, Category, list(category_ids))

    changed += _upsert(
        conn,
        MerchantDirectory,
        [
            {
                "id": fixed_id("merchant_directory", m.key),
                "key": m.key,
                "pattern": m.pattern,
                "normalized_name": m.name,
                "category_id": category_ids[m.category] if m.category else None,
                "kind": m.kind,
                "active": True,
                "seed_version": data.merchants_version,
            }
            for m in data.merchants
        ],
    )
    changed += _deactivate_missing(conn, MerchantDirectory, [m.key for m in data.merchants])

    changed += _upsert(
        conn,
        Rule,
        [
            {
                "id": fixed_id("rules", r.key),
                "key": r.key,
                "layer": r.layer,
                "priority": r.priority,
                "conditions": r.conditions,
                "action": {
                    "flow_type": r.flow_type,
                    "category_id": str(category_ids[r.category]),
                },
                "created_by": "system",
                "active": True,
                "seed_version": data.rules_version,
            }
            for r in data.rules
        ],
    )
    changed += _deactivate_missing(conn, Rule, [r.key for r in data.rules])
    return changed


def apply_seeds(settings: Settings, data: SeedData | None = None) -> SeedResult:
    data = data or load_seed_files()
    validate(data)
    engine = create_engine(settings.sqlalchemy_url, poolclass=NullPool)
    try:
        with engine.begin() as conn:
            conn.execute(select(func.pg_advisory_xact_lock(_LOCK_ID)))
            changed = _write(conn, data)
    finally:
        engine.dispose()
    return SeedResult(changed, len(data.categories), len(data.merchants), len(data.rules))
