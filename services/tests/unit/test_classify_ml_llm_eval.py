"""The learned model, the LLM adapter (AC7.4, AC7.5) and make accuracy (AC7.1 tool)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from arthashastra.classify import eval as accuracy
from arthashastra.classify import llm, ml

CATEGORIES = ["spending.food_and_dining", "spending.groceries", "spending.cash"]


def samples(n: int = 30) -> list[ml.Sample]:
    out = []
    for i in range(n):
        for name, category in (("TASTY BITES", CATEGORIES[0]), ("FRESH MART", CATEGORIES[1])):
            out.append(ml.Sample(f"{name} {i}", ("UPI",), "upi", "debit", 20_000, category))
    return out


def test_model_learns() -> None:
    model = ml.train(samples())
    assert model is not None and model.accuracy > 0.9 and model.labels == 60
    category, probability = model.predict("TASTY BITES 7", ("UPI",), "upi", "debit", 20_000)  # type: ignore[misc]
    assert category == CATEGORIES[0] and 0 < probability <= 1
    weights = ml.export_weights(model)
    assert weights["classes"] == sorted(CATEGORIES[:2])
    assert len(weights["coef"]) == 1  # two classes: one row
    assert len(weights["vocab"]) == len(weights["idf"]) <= ml.MAX_FEATURES


def test_too_few_labels_or_one_category_gives_no_model() -> None:
    assert ml.train(samples(5)) is None
    assert ml.train([s for s in samples() if s.category_key == CATEGORIES[0]]) is None


def test_features_hold_no_amount() -> None:
    text = ml.features("SHOP", ["NACH DR"], "nach", "debit", 123_456_700)
    assert "123" not in text and "A_7" in text and "C_NACH_DR" in text


class Fake:
    def __init__(self, text: str, tokens: tuple[int, int] = (50, 10)) -> None:
        self.reply = llm.Reply(text, *tokens)
        self.sent: list[tuple[str, str, dict[str, object]]] = []

    async def complete(self, *, system: str, user: str, schema: dict[str, object]) -> llm.Reply:
        self.sent.append((system, user, schema))
        return self.reply


async def test_llm_masking() -> None:
    """AC7.5: no account, UPI ID, name, phone or PAN in what is sent."""
    fake = Fake(json.dumps({"category": CATEGORIES[0], "confidence": 0.99}))
    secrets = ["rakesh@okhdfc", "9812345678", "ABCDE1234F", "12345678901234", "Rakesh Sharma"]
    found = await llm.classify(
        fake,
        match_text="PAID " + " ".join(secrets) + " TO CAFE",
        mode="upi",
        direction="debit",
        amount_paise=12_345_600,
        categories=CATEGORIES,
        known_names=["Rakesh Sharma"],
    )
    assert found is not None and found.confidence == 0.85  # capped
    ((_, user, schema),) = fake.sent
    for secret in secrets:
        assert secret.lower() not in user.lower()
    assert "12345600" not in user and json.loads(user)["amount_rupees_digits"] == 6
    assert schema["properties"]["category"]["enum"] == CATEGORIES  # type: ignore[index]


@pytest.mark.parametrize(
    "text",
    ["not json", "{}", '{"category": "spending.invented", "confidence": 0.9}',
     '{"category": "spending.cash", "confidence": 3}', '{"category": 5, "confidence": 0.5}'],
)  # fmt: skip
async def test_llm_reply_must_be_exactly_what_was_asked(text: str) -> None:
    got = await llm.classify(
        Fake(text), match_text="X", mode="upi", direction="debit", amount_paise=100,
        categories=CATEGORIES,
    )  # fmt: skip
    assert got is None


def test_llm_cost() -> None:
    label = llm.LlmLabel("spending.cash", 0.5, 1_000_000, 1_000_000)
    assert label.cost_micro_usd == 450_000


def write(directory: Path, rows: list[dict[str, Any]]) -> Path:
    (directory / "set.jsonl").write_text("\n".join(json.dumps(r) for r in rows), encoding="utf-8")
    return directory


def row(text: str, category: str, **extra: Any) -> dict[str, Any]:
    return {
        "text": text, "codes": ["UPI"], "mode": "upi", "direction": "debit",
        "amount_paise": 30_000, "flow_type": category.split(".")[0], "category": category,
        **extra,
    }  # fmt: skip


def test_accuracy_without_data_is_pending_not_a_pass(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert accuracy.main([str(tmp_path)]) == 0
    assert "PENDING" in capsys.readouterr().out


def test_accuracy_reports_and_gates(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    good = [row("SWIGGY", "spending.food_and_dining") for _ in range(10)]
    assert accuracy.main([str(write(tmp_path, good))]) == 0
    assert "precision of automatic labels 100.0%" in capsys.readouterr().out
    wrong = [*good, *[row("SWIGGY", "spending.groceries") for _ in range(10)]]
    assert accuracy.main([str(write(tmp_path, wrong))]) == 1
    assert "FAIL: overall" in capsys.readouterr().out


def test_flow_gate_checks_the_flow_type_only(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    good = [row("SWIGGY", "spending.food_and_dining") for _ in range(10)]
    # Wrong sub category, right flow: the strict gate fails, the flow gate passes.
    near = [*good, *[row("SWIGGY", "spending.groceries") for _ in range(10)]]
    assert accuracy.main([str(write(tmp_path, near)), "--gate", "flow"]) == 0
    assert "PASS: same flow type 100.0%" in capsys.readouterr().out
    assert accuracy.main([str(write(tmp_path, near))]) == 1
    capsys.readouterr()
    # Wrong flow: money out counted as income in the gold set.
    off = [*good, *[row("SWIGGY", "income.salary") for _ in range(10)]]
    assert accuracy.main(["--gate", "flow", str(write(tmp_path, off))]) == 1
    assert "FAIL: same flow type" in capsys.readouterr().out
    assert accuracy.main([str(tmp_path), "--gate", "nonsense"]) == 2


def test_accuracy_gate_for_own_moves(tmp_path: Path) -> None:
    rows = [row("X", "own_move.self_transfer", own_payment_id_kind="upi") for _ in range(30)]
    rows.append(row("X", "own_move.credit_card_bill", own_payment_id_kind="upi"))
    assert accuracy.evaluate(rows)["failures"] == ["own_move 96.8% is below 99%"]
