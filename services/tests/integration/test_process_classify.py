"""/process/classify, /ml/train and /llm/proxy: AC7.4, AC7.5 (server side) and AC-P1."""

from __future__ import annotations

import json
import math
import re
from typing import Any

import httpx
import psycopg
import pytest
from fastapi import FastAPI

from arthashastra.classify import llm
from arthashastra.config import Settings

from .conftest import AppUser, Clock, bearer, login

pytestmark = pytest.mark.integration
# ruff: noqa: S608
API = "/api/v1"
FOOD = "spending.food_and_dining"
GROCERIES = "spending.groceries"


def _txn(ref: str, **over: Any) -> dict[str, Any]:
    return {
        "ref": ref,
        "counterparty": "SWIGGY",
        "direction": "debit",
        "amount_paise": 25000,
        "mode": "upi",
        "codes": ["UPI"],
        **over,
    }


def _counts(conninfo: str) -> dict[str, int]:
    with psycopg.connect(conninfo) as c:
        tables = [
            t
            for (t,) in c.execute(
                "SELECT table_name FROM information_schema.tables WHERE table_schema='public'"
            )
        ]
        return {t: c.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0] for t in tables}  # type: ignore[index]


async def _h(client: httpx.AsyncClient, user: AppUser, clock: Clock) -> dict[str, str]:
    return bearer(await login(client, user, clock))


async def _classify(
    client: httpx.AsyncClient, h: dict[str, str], txns: list[dict[str, Any]], rules: Any = ()
) -> httpx.Response:
    return await client.post(
        f"{API}/process/classify",
        json={"transactions": txns, "rules_snapshot": {"user_rules": list(rules)}},
        headers=h,
    )


async def test_classify_layers_and_provenance(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    h = await _h(client, user, clock)
    before = _counts(settings.conninfo)
    r = await _classify(
        client,
        h,
        [
            _txn("merchant"),
            _txn("bill", counterparty="HDFC CREDIT CARD", own_payment_id_kind="card"),
            _txn("nothing", counterparty="XQZ UNHEARD OF"),
        ],
    )
    assert r.status_code == 200, r.text
    by_ref = {x["ref"]: x["label"] for x in r.json()["results"]}
    assert by_ref["merchant"]["category_key"] == FOOD
    assert (
        by_ref["merchant"]["rule_id"].startswith("dir.") and by_ref["merchant"]["confidence"] == 0.9
    )
    assert (
        by_ref["bill"]["flow_type"] == "own_move" and by_ref["bill"]["label_source"] == "ownership"
    )
    assert by_ref["nothing"] is None
    assert _counts(settings.conninfo) == before  # AC-P1


async def test_user_rule_beats_the_directory(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    h = await _h(client, user, clock)
    rule = {
        "id": "r1",
        "priority": 10,
        "flow_type": "spending",
        "category_key": GROCERIES,
        "conditions": {"all": [{"op": "eq", "field": "counterparty_hmac", "value": "abc123"}]},
    }
    r = await _classify(client, h, [_txn("a", counterparty_hmac="abc123")], [rule])
    label = r.json()["results"][0]["label"]
    assert (label["category_key"], label["rule_id"], label["label_source"]) == (
        GROCERIES,
        "user.r1",
        "user",
    )
    other = await _classify(client, h, [_txn("b", counterparty_hmac="zzz")], [rule])
    assert other.json()["results"][0]["label"]["category_key"] == FOOD


@pytest.mark.parametrize(
    "conditions",
    [
        {"all": [{"op": "regex", "field": "text", "value": "(a+)+$"}]},  # not allowed for users
        {"all": [{"op": "eq", "field": "own_payment_id_kind", "value": "card"}]},
        {"all": []},
    ],
)
async def test_unsafe_user_rules_are_refused(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, conditions: dict[str, Any]
) -> None:
    h = await _h(client, user, clock)
    rule = {
        "id": "r",
        "priority": 1,
        "flow_type": "spending",
        "category_key": FOOD,
        "conditions": conditions,
    }
    assert (await _classify(client, h, [_txn("a")], [rule])).status_code == 422
    bad = {
        **rule,
        "category_key": "spending.made_up",
        "conditions": {"all": [{"op": "direction", "value": "debit"}]},
    }
    assert (await _classify(client, h, [_txn("a")], [bad])).status_code == 422


def _examples(n: int = 40) -> list[dict[str, Any]]:
    out = []
    for i in range(n):
        name, label = ("TASTY BITES", FOOD) if i % 2 else ("FRESH MART", GROCERIES)
        out.append(
            {
                "text": f"{name} {i}",
                "mode": "upi",
                "amount_bucket": 3,
                "codes": ["UPI"],
                "label": label,
            }
        )
    return out


async def test_train_returns_weights_and_keeps_nothing(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, settings: Settings
) -> None:
    h = await _h(client, user, clock)
    before = _counts(settings.conninfo)
    r = await client.post(f"{API}/ml/train", json={"examples": _examples()}, headers=h)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["trained"] and out["eval_accuracy"] > 0.9
    assert sorted(out["weights"]["classes"]) == [FOOD, GROCERIES]
    few = await client.post(f"{API}/ml/train", json={"examples": _examples(5)}, headers=h)
    assert few.json() == {
        "trained": False,
        "reason": "too-few-labels",
        "weights": None,
        "eval_accuracy": None,
    }
    bad = _examples()
    bad[0]["label"] = "spending.nonsense"
    assert (
        await client.post(f"{API}/ml/train", json={"examples": bad}, headers=h)
    ).status_code == 422
    assert _counts(settings.conninfo) == before


def _python_predict(w: dict[str, Any], features: str) -> tuple[str, float]:
    """The arithmetic the device repeats, written out once more as a check of the export."""

    def tfidf(counts: dict[int, float], idf: list[float], offset: int) -> dict[int, float]:
        x = {i: c * idf[i] for i, c in counts.items()}
        norm = math.sqrt(sum(v * v for v in x.values())) or 1.0
        return {offset + i: v / norm for i, v in x.items()}

    chars: dict[int, float] = {}
    for word in features.split():
        padded = f" {word} "
        for n in range(w["ngram_range"][0], w["ngram_range"][1] + 1):
            for g in [padded[i : i + n] for i in range(max(1, len(padded) - n + 1))]:
                if g in w["vocab"]:
                    chars[w["vocab"][g]] = chars.get(w["vocab"][g], 0) + 1
    x = tfidf(chars, w["idf"], 0)
    if w.get("version", 1) >= 2:  # whole words and pairs of words, after the character columns
        tokens = re.findall(r"[A-Z0-9_]+", features)
        lo, hi = w["word_ngram_range"]
        grams = [
            " ".join(tokens[i : i + n])
            for n in range(lo, hi + 1)
            for i in range(len(tokens) - n + 1)
        ]
        words: dict[int, float] = {}
        for g in grams:
            if g in w["word_vocab"]:
                words[w["word_vocab"][g]] = words.get(w["word_vocab"][g], 0) + 1
        x.update(tfidf(words, w["word_idf"], len(w["idf"])))
    logits = [
        sum(row[i] * v for i, v in x.items()) + b
        for row, b in zip(w["coef"], w["intercept"], strict=True)
    ]
    if len(w["classes"]) == 2:
        p1 = 1 / (1 + math.exp(-logits[0]))
        probs = [1 - p1, p1]
    else:
        top = max(logits)
        exps = [math.exp(v - top) for v in logits]
        probs = [e / sum(exps) for e in exps]
    best = max(range(len(probs)), key=probs.__getitem__)
    return w["classes"][best], probs[best]


def test_exported_weights_reproduce_the_model() -> None:
    from pathlib import Path

    data = json.loads(
        (Path(__file__).parents[3] / "fixtures" / "ml-parity.json").read_text(encoding="utf-8")
    )
    for case in data["cases"]:
        category, probability = _python_predict(data["weights"], case["features"])
        assert category == case["expected"]
        assert probability == pytest.approx(case["probability"], abs=1e-9)


class FakeLlm:
    def __init__(self) -> None:
        self.calls: list[str] = []

    async def complete(self, *, system: str, user: str, schema: dict[str, object]) -> llm.Reply:
        self.calls.append(user)
        return llm.Reply(json.dumps({"category": FOOD, "confidence": 0.9}), 120, 12)


@pytest.fixture
def llm_on(app: FastAPI, settings: Settings) -> FakeLlm:
    fake = FakeLlm()
    app.state.settings = settings.model_copy(
        update={"llm_enabled": True, "llm_monthly_token_cap": 500}
    )
    app.state.llm_client = fake
    return fake


async def test_llm_off_by_default(client: httpx.AsyncClient, user: AppUser, clock: Clock) -> None:
    """AC7.4: with the LLM off the proxy refuses and nothing else depends on it."""
    h = await _h(client, user, clock)
    r = await client.post(
        f"{API}/llm/proxy", json={"purpose": "classify", "masked_prompt": "SWIGGY"}, headers=h
    )
    assert r.status_code == 403


async def test_llm_masking_and_cap(
    client: httpx.AsyncClient, user: AppUser, clock: Clock, llm_on: FakeLlm, settings: Settings
) -> None:
    """AC7.5 (server side): a prompt with personal data never reaches the model."""
    h = await _h(client, user, clock)
    for leaked in ("pay to rahul@ybl", "call 9876543210", "PAN ABCDE1234F", "a/c 123456789012"):
        r = await client.post(
            f"{API}/llm/proxy", json={"purpose": "classify", "masked_prompt": leaked}, headers=h
        )
        assert r.status_code == 422, leaked
    assert llm_on.calls == []
    ok = await client.post(
        f"{API}/llm/proxy",
        json={"purpose": "classify", "masked_prompt": "SWIGGY [UPI] mode upi"},
        headers=h,
    )
    assert ok.status_code == 200 and ok.json()["input_tokens"] == 120
    with psycopg.connect(settings.conninfo) as c:
        rows = c.execute(
            "SELECT input_tokens, output_tokens FROM llm_usage WHERE user_id=%s", (user.id,)
        ).fetchall()
    assert rows == [(120, 12)]
    for _ in range(3):  # 132 tokens each: the cap of 500 is reached
        await client.post(
            f"{API}/llm/proxy", json={"purpose": "classify", "masked_prompt": "SWIGGY"}, headers=h
        )
    capped = await client.post(
        f"{API}/llm/proxy", json={"purpose": "classify", "masked_prompt": "SWIGGY"}, headers=h
    )
    assert capped.status_code == 403
