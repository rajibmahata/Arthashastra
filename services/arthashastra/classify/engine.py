"""The rule engine: layers 1 to 5 of docs/06-CLASSIFICATION-RULES.md as pure functions.

Layer 6 (the learned model) and layer 7 (the LLM) are added by the caller; they return their own
labels. Nothing here reads the database: the rows are loaded into ``EngineRule`` and
``DirEntry`` first, so the same code serves the agent, the rule preview and ``make accuracy``.

Every label carries the rule id, a confidence and the source (hard rule 4).
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any

from rapidfuzz import fuzz

AUTO_THRESHOLD = 0.80
LAYER_ORDER = ("user", "ownership", "structural", "recurrence")
CONFIDENCE = {"user": 1.0, "ownership": 1.0, "structural": 1.0, "recurrence": 0.95}
DIRECTORY_CONFIDENCE = 0.9
FUZZY_MIN_RATIO = 90
FUZZY_MIN_LENGTH = 6
BANK_KINDS = frozenset({"bank", "nbfc"})
# What a rule may test. User rules get the safe subset (no regex: it could be made to hang).
USER_OPS = frozenset(
    {"eq", "in", "contains_any", "amount_between", "direction", "mode_in", "day_of_month_between"}
)
ALL_OPS = USER_OPS | {"regex", "counterparty_kind_in", "same_amount_as_series"}
USER_FIELDS = frozenset({"counterparty_hmac", "text"})
_MAX_DEPTH = 6


@dataclass(frozen=True)
class TxnView:
    """What the rules may know about one transaction."""

    direction: str
    amount_paise: int
    mode: str
    text: str  # upper case, single spaces: the counterparty and the short codes
    counterparty: str  # normalised match text of the counterparty, "" if none
    counterparty_hmac: str = ""  # hex of counterparties.name_hmac
    counterparty_kind: str | None = None
    own_payment_id_kind: str | None = None  # the payee is an own card, wallet or UPI ID
    counterparty_is_own_bank: bool = False
    day_of_month: int = 1
    recurring_kind: str | None = None
    same_amount_as_series: bool = False


@dataclass(frozen=True)
class EngineRule:
    rule_id: str  # system rule key, or user.<id>
    layer: str
    priority: int
    conditions: Mapping[str, Any]
    flow_type: str
    category_key: str


@dataclass(frozen=True)
class DirEntry:
    key: str
    pattern: str
    name: str
    kind: str
    category_key: str | None  # None for banks and NBFCs: they tell the kind, not the label


@dataclass(frozen=True)
class Label:
    flow_type: str
    category_key: str
    confidence: float
    rule_id: str
    source: str  # one of LABEL_SOURCES
    merchant: str | None = None  # directory name: becomes the level 3 category

    @property
    def auto(self) -> bool:
        return self.confidence >= AUTO_THRESHOLD


@dataclass(frozen=True)
class DirectoryMatch:
    entry: DirEntry


@lru_cache(maxsize=512)
def _regex(pattern: str) -> re.Pattern[str]:
    return re.compile(pattern, re.IGNORECASE)


@lru_cache(maxsize=1024)
def _word(pattern: str) -> re.Pattern[str]:
    return re.compile(rf"(?<![A-Z0-9]){re.escape(pattern)}(?![A-Z0-9])")


class Directory:
    """The merchant directory. The longest matching pattern wins (AMAZON PRIME before AMAZON)."""

    def __init__(self, entries: Iterable[DirEntry]) -> None:
        self.entries = sorted(entries, key=lambda e: (-len(e.pattern), e.pattern))

    def match(self, counterparty: str) -> DirEntry | None:
        if not counterparty:
            return None
        for entry in self.entries:
            if _word(entry.pattern).search(counterparty):
                return entry
        return self._fuzzy(counterparty)

    def _fuzzy(self, counterparty: str) -> DirEntry | None:
        """A typo in a name: windows of as many words as the pattern, ratio of 90 or more."""
        words = counterparty.split()
        best: tuple[float, DirEntry] | None = None
        for entry in self.entries:
            if entry.kind in BANK_KINDS or len(entry.pattern) < FUZZY_MIN_LENGTH:
                continue
            size = len(entry.pattern.split())
            for start in range(max(0, len(words) - size) + 1):
                ratio = fuzz.ratio(entry.pattern, " ".join(words[start : start + size]))
                if ratio >= FUZZY_MIN_RATIO and (best is None or ratio > best[0]):
                    best = (ratio, entry)
        return best[1] if best else None


@dataclass
class Facts:
    """The fields of docs/06 that the engine adds to a view."""

    view: TxnView
    directory: DirEntry | None = None
    fields: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        v, d = self.view, self.directory
        self.fields = {
            "text": v.text,
            "counterparty_hmac": v.counterparty_hmac,
            "own_payment_id_kind": v.own_payment_id_kind,
            "counterparty_is_own_bank": v.counterparty_is_own_bank,
            "directory_match": d is not None,
            "directory_category": d.category_key if d else None,
        }

    @property
    def kind(self) -> str | None:
        return self.directory.kind if self.directory else self.view.counterparty_kind


def _test(node: Mapping[str, Any], facts: Facts) -> bool:
    op, v = node["op"], facts.view
    value: Any = node.get("value")
    if op == "direction":
        return bool(v.direction == value)
    if op == "mode_in":
        return v.mode in value
    if op == "counterparty_kind_in":
        return facts.kind in value
    if op == "amount_between":
        return bool(value[0] <= v.amount_paise <= value[1])
    if op == "day_of_month_between":
        return bool(value[0] <= v.day_of_month <= value[1])
    if op == "same_amount_as_series":
        return v.same_amount_as_series is bool(value)
    actual = facts.fields.get(node.get("field", ""))
    if op == "eq":
        return bool(actual == value)
    if op == "in":
        return actual in value
    if actual is None:
        return False
    if op == "contains_any":
        return any(str(item).upper() in str(actual).upper() for item in value)
    if op == "regex":
        return _regex(value).search(str(actual)) is not None
    return False


def evaluate(node: Mapping[str, Any], facts: Facts, depth: int = 0) -> bool:
    """A group (all, any, not) or a test. An unknown shape never matches."""
    if depth > _MAX_DEPTH:
        return False
    if "all" in node:
        return all(evaluate(n, facts, depth + 1) for n in node["all"])
    if "any" in node:
        return any(evaluate(n, facts, depth + 1) for n in node["any"])
    if "not" in node:
        return not evaluate(node["not"], facts, depth + 1)
    return "op" in node and _test(node, facts)


class ConditionError(ValueError):
    """A user rule that is not allowed. The message names the problem, never the data."""


def check_user_conditions(node: Any, depth: int = 0) -> None:
    """User rules use groups, a small set of tests, and only fields known to be safe."""
    if depth > _MAX_DEPTH or not isinstance(node, dict):
        raise ConditionError("The rule is too deep or not an object")
    if "all" in node or "any" in node:
        group = node.get("all", node.get("any"))
        if not isinstance(group, list) or not group or len(group) > 20:
            raise ConditionError("A group needs 1 to 20 conditions")
        for child in group:
            check_user_conditions(child, depth + 1)
        return
    if "not" in node:
        check_user_conditions(node["not"], depth + 1)
        return
    op = node.get("op")
    if op not in USER_OPS:
        raise ConditionError("This test is not allowed in your own rules")
    if op in ("eq", "in", "contains_any") and node.get("field") not in USER_FIELDS:
        raise ConditionError("This field is not allowed in your own rules")
    value: Any = node.get("value")
    if op in ("amount_between", "day_of_month_between"):
        ok = isinstance(value, list) and len(value) == 2 and all(type(x) is int for x in value)
        if not ok or value[0] > value[1]:
            raise ConditionError("Give a range as [lowest, highest]")
    elif op in ("in", "contains_any", "mode_in"):
        if not isinstance(value, list) or not 0 < len(value) <= 50:
            raise ConditionError("Give a list of 1 to 50 values")
        if not all(isinstance(x, str) and 0 < len(x) <= 80 for x in value):
            raise ConditionError("Values must be short text")
    elif not isinstance(value, str | int) or isinstance(value, bool) or len(str(value)) > 80:
        raise ConditionError("Give a short value")


def flow_of(category_key: str) -> str:
    return category_key.split(".")[0]


class Engine:
    def __init__(self, rules: Sequence[EngineRule], directory: Directory) -> None:
        self.directory = directory
        self.by_layer = {
            layer: sorted((r for r in rules if r.layer == layer), key=lambda r: r.priority)
            for layer in LAYER_ORDER
        }

    def facts(self, view: TxnView) -> Facts:
        return Facts(view, self.directory.match(view.counterparty))

    def run_layers(
        self, view: TxnView, layers: Iterable[str], facts: Facts | None = None
    ) -> Label | None:
        facts = facts or self.facts(view)
        for layer in layers:
            for rule in self.by_layer[layer]:
                if evaluate(rule.conditions, facts):
                    return Label(
                        rule.flow_type,
                        rule.category_key,
                        CONFIDENCE[layer],
                        rule.rule_id,
                        layer,
                    )
        return None

    def by_directory(self, view: TxnView, facts: Facts | None = None) -> Label | None:
        """Layer 5. Labels apply to debits only: a credit from a merchant is not spending."""
        entry = (facts or self.facts(view)).directory
        if entry is None or entry.category_key is None or view.direction != "debit":
            return None
        return Label(
            flow_of(entry.category_key),
            entry.category_key,
            DIRECTORY_CONFIDENCE,
            f"dir.{entry.key}",
            "directory",
            entry.name,
        )

    def classify(self, view: TxnView) -> Label | None:
        """Layers 1 to 5. The recurrence layer needs ``recurring_kind`` set by M7."""
        facts = self.facts(view)
        found = self.run_layers(view, ("user", "ownership", "structural"), facts)
        if found:
            return found
        if view.recurring_kind == "subscription":
            return Label(
                "spending", "spending.subscriptions", 0.95, "sys.recurrence.subscription",
                "recurrence",
            )  # fmt: skip
        return self.run_layers(view, ("recurrence",), facts) or self.by_directory(view, facts)
