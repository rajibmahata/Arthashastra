"""Seed files: complete against docs/06, internally consistent, known operators only."""

from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest

from arthashastra.db.seed import (
    FIELDS,
    FLOW_TYPES,
    OPERATORS,
    PARTY_KINDS,
    SeedData,
    SeedError,
    fixed_id,
    load_seed_files,
    validate,
)

DOC06 = Path(__file__).resolve().parents[3] / "docs" / "06-CLASSIFICATION-RULES.md"


@pytest.fixture(scope="module")
def data() -> SeedData:
    return load_seed_files()


def _doc_taxonomy() -> dict[str, list[str]]:
    section = DOC06.read_text(encoding="utf-8").split("## Category taxonomy")[1]
    section = section.split("## Normalisation")[0]
    rows = re.findall(r"^\| (\w+) \| (.+?) \|$", section, re.MULTILINE)
    return {f: [n.strip() for n in names.split(",")] for f, names in rows if f in FLOW_TYPES}


def test_every_category_in_doc_06_exists(data: SeedData) -> None:
    doc = _doc_taxonomy()
    assert set(doc) == set(FLOW_TYPES)
    for flow, names in doc.items():
        seeded = [c.name for c in data.categories if c.flow_type == flow and c.level == 2]
        assert seeded == names, flow
    assert [c.key for c in data.categories if c.level == 1] == list(FLOW_TYPES)


def test_operator_list_matches_doc_06() -> None:
    line = next(
        ln for ln in DOC06.read_text(encoding="utf-8").splitlines() if "Condition operators:" in ln
    )
    assert set(re.findall(r"`(\w+)`", line)) == set(OPERATORS)


def _leaves(node: dict[str, Any]) -> Iterator[dict[str, Any]]:
    if "not" in node:
        yield from _leaves(node["not"])
        return
    for group in ("all", "any"):
        if group in node:
            for child in node[group]:
                yield from _leaves(child)
            return
    yield node


def test_rules_use_known_operators_and_real_categories(data: SeedData) -> None:
    categories = {c.key: c for c in data.categories}
    assert data.rules
    for rule in data.rules:
        assert rule.key.startswith("sys."), rule.key
        assert rule.layer in ("ownership", "structural"), rule.key
        category = categories[rule.category]
        assert category.level == 2 and category.flow_type == rule.flow_type, rule.key
        for leaf in _leaves(rule.conditions):
            assert leaf["op"] in OPERATORS, rule.key
            if "field" in leaf:
                assert leaf["field"] in FIELDS, rule.key
            if leaf["op"] == "regex":
                re.compile(leaf["value"])


def test_merchants_point_at_real_categories(data: SeedData) -> None:
    categories = {c.key for c in data.categories if c.level == 2}
    assert 180 <= len(data.merchants) <= 400
    for m in data.merchants:
        assert m.kind in PARTY_KINDS, m.key
        # Banks and NBFCs only tell the structural rules what the payee is, so no label.
        # AMAZON PAY has none either: it only stops AMAZON from labelling it as shopping.
        if m.kind in ("bank", "nbfc") or m.pattern == "AMAZON PAY":
            assert m.category is None, m.key
        else:
            assert m.category in categories, m.key
        assert not re.search(r"\d{5}", m.pattern), m.key
    kinds = {m.kind for m in data.merchants}
    assert {"merchant", "bank", "nbfc", "amc", "rta", "broker", "insurer", "govt"} <= kinds


def test_keys_and_patterns_are_unique(data: SeedData) -> None:
    for entries in (data.categories, data.merchants, data.rules):
        keys = [e.key for e in entries]
        assert len(keys) == len(set(keys))
    patterns = [m.pattern for m in data.merchants]
    assert len(patterns) == len(set(patterns))


def test_fixed_ids_are_stable_uuid7() -> None:
    a = fixed_id("categories", "spending.cash")
    assert a == fixed_id("categories", "spending.cash")
    assert a.version == 7 and a.variant == "specified in RFC 4122"
    assert a != fixed_id("rules", "spending.cash")
    # pinned: changing the derivation would give every seed row a new id
    assert str(a) == "01a25d3f-ec00-7b1d-aede-550fec143538"


def _rule(data: SeedData, key: str) -> dict[str, Any]:
    return next(r.conditions for r in data.rules if r.key == key)


def test_short_keywords_match_whole_words_only(data: SeedData) -> None:
    def pattern(key: str) -> re.Pattern[str]:
        return re.compile(
            next(x["value"] for x in _leaves(_rule(data, key)) if x["op"] == "regex"), re.I
        )

    assert pattern("sys.emi.lender").search("ACH DR HDFC LOAN EMI")
    assert not pattern("sys.emi.lender").search("LIC PREMIUM")
    assert pattern("sys.investment.rd_fd").search("TO RD 12")
    assert not pattern("sys.investment.rd_fd").search("CARD PAYMENT")
    assert pattern("sys.refund.reversal").search("UPI REV")
    assert not pattern("sys.refund.reversal").search("REVOLUT")


def test_invalid_seed_data_is_refused(data: SeedData) -> None:
    for broken in (
        replace(data, merchants=(*data.merchants, replace(data.merchants[0], category="x.y"))),
        replace(data, rules=(replace(data.rules[0], conditions={"all": [{"op": "like"}]}),)),
        replace(data, rules=(replace(data.rules[0], flow_type="income"),)),
        replace(data, categories=(*data.categories, data.categories[0])),
    ):
        with pytest.raises(SeedError):
            validate(broken)


IFSC_PREFIXES = (
    "SBIN HDFC ICIC UTIB KKBK INDB YESB IDFB FDRL RATN PUNB BARB CNRB UBIN BKID IDIB IBKL "
    "AUBL BDBL SCBL HSBC CITI AIRP PYTM IPOS FINO MAHB CBIN IOBA UCBA PSIB DBSS SIBL KARB "
    "KVBL CIUB TMBL DCBL JAKA ESFB UJVN"
).split()


def test_patterns_are_normalised_unique_and_long_enough(data: SeedData) -> None:
    patterns = [m.pattern for m in data.merchants]
    assert len(patterns) == len(set(patterns))
    for pattern in patterns:
        assert pattern == " ".join(pattern.upper().split()), pattern
        assert len(pattern) >= 4, pattern


def test_no_ifsc_prefix_is_a_pattern(data: SeedData) -> None:
    """SBIN and friends sit inside every IFSC code and UPI narration of that bank."""
    assert {m.pattern for m in data.merchants} & set(IFSC_PREFIXES) == set()
    broken = replace(data, merchants=(replace(data.merchants[0], pattern="SBIN"),))
    with pytest.raises(SeedError):
        validate(broken)


def test_patterns_that_clash_with_other_payees(data: SeedData) -> None:
    by_pattern = {m.pattern: m for m in data.merchants}
    assert "YATRA" not in by_pattern and "YATRA ONLINE" in by_pattern
    assert by_pattern["AIRTEL PAYMENTS BANK"].kind == "bank"
    assert by_pattern["AMAZON PAY"].category is None


def test_layer_and_priority_are_unique(data: SeedData) -> None:
    order = [(r.layer, r.priority) for r in data.rules]
    assert len(order) == len(set(order))
    twin = replace(data.rules[0], key="sys.twin")
    with pytest.raises(SeedError):
        validate(replace(data, rules=(*data.rules, twin)))


def test_not_group_is_validated(data: SeedData) -> None:
    rule = data.rules[0]
    leaf = {"op": "direction", "value": "debit"}
    validate(replace(data, rules=(replace(rule, conditions={"all": [{"not": leaf}]}),)))
    for bad in ({"not": [leaf]}, {"not": {"op": "like"}}, {"not": leaf, "any": [leaf]}):
        with pytest.raises(SeedError):
            validate(replace(data, rules=(replace(rule, conditions={"all": [bad]}),)))


def _matches(node: dict[str, Any], facts: dict[str, Any]) -> bool:
    """Reference reading of docs/06 for the operators the seeds use (the engine is M6)."""
    if "all" in node:
        return all(_matches(n, facts) for n in node["all"])
    if "any" in node:
        return any(_matches(n, facts) for n in node["any"])
    if "not" in node:
        return not _matches(node["not"], facts)
    op, value = node["op"], node["value"]
    if op == "eq":
        return bool(facts.get(node["field"]) == value)
    if op == "regex":
        return re.search(value, facts.get("text", ""), re.IGNORECASE) is not None
    if op == "direction":
        return bool(facts["direction"] == value)
    if op == "mode_in":
        return facts["mode"] in value
    if op == "counterparty_kind_in":
        return facts.get("kind") in value
    if op == "amount_between":
        return bool(value[0] <= facts.get("amount", 0) <= value[1])
    raise AssertionError(op)


def _fires(data: SeedData, key: str, **facts: Any) -> bool:
    base = {"direction": "debit", "mode": "neft", "text": "", "directory_match": False}
    return _matches(_rule(data, key), base | facts)


@pytest.mark.parametrize(
    ("facts", "expected"),
    [
        ({"text": "NPS CONTRIBUTION DEC"}, True),
        ({"text": "TO NPS TRUST"}, True),
        ({"text": "PRAN 110012345678"}, True),
        ({"text": "PRAN:110012345678", "mode": "upi"}, True),
        ({"text": "PROTEAN", "kind": "govt", "directory_category": "investment.nps"}, True),
        ({"text": "UPI-PRAN KUMAR", "mode": "upi"}, False),
        ({"text": "PRAN"}, False),
        ({"text": "NPS", "mode": "upi"}, False),
        ({"text": "NPS STORES"}, False),
        ({"text": "NPS CONTRIBUTION", "kind": "person"}, False),
    ],
)
def test_nps_rule(data: SeedData, facts: dict[str, Any], expected: bool) -> None:
    assert _fires(data, "sys.investment.nps", **facts) is expected


def test_subscription_rule_needs_a_subscription_payee(data: SeedData) -> None:
    key = "sys.subscription.mandate"
    facts = {"text": "UPI AUTOPAY", "mode": "upi", "kind": "merchant"}
    assert _fires(data, key, **facts, directory_category="spending.subscriptions")
    assert not _fires(data, key, **facts, directory_category="spending.bills_and_utilities")
    assert not _fires(data, key, **facts)


@pytest.mark.parametrize("key", ["sys.own.card_bill", "sys.own.wallet_top_up"])
def test_own_payee_rules_ignore_card_and_cash_modes(data: SeedData, key: str) -> None:
    kind = "card" if key.endswith("card_bill") else "wallet"
    for mode in ("upi", "imps", "neft", "bill"):
        assert _fires(data, key, mode=mode, own_payment_id_kind=kind), mode
    for mode in ("pos", "ecom", "atm", "other"):
        assert not _fires(data, key, mode=mode, own_payment_id_kind=kind), mode


def test_emi_rule_leaves_card_payments_alone(data: SeedData) -> None:
    key = "sys.emi.lender"
    assert _fires(data, key, mode="nach", kind="nbfc", text="BAJAJ FINANCE")
    for text in ("SBI CARDS", "HDFC CREDIT CARD", "CC 000123 AUTOPAY", "CCPAY"):
        assert not _fires(data, key, mode="nach", kind="bank", text=text), text


def test_e_challan_is_not_tax(data: SeedData) -> None:
    key = "sys.tax.challan"
    assert _fires(data, key, text="CHALLAN 281")
    assert _fires(data, key, text="CBDT E-CHALLAN")
    for text in ("E-CHALLAN TRAFFIC", "E CHALLAN", "ECHALLAN PARIVAHAN"):
        assert not _fires(data, key, text=text), text
