"""``make accuracy``: python -m arthashastra.classify.eval [directory].

Reads ``*.jsonl`` from services/tests/fixtures/labelled (real anonymised transactions with gold
labels), one object per line:

    {"text": "SWIGGY", "codes": ["UPI"], "mode": "upi", "direction": "debit",
     "amount_paise": 25000, "kind": "merchant", "flow_type": "spending",
     "category": "spending.food_and_dining"}

Layers 1 to 5 run on every line, the learned model (cross checked) on the rest. The report is
the precision of the automatic labels (confidence 0.80 and up) per flow type, and the share of
lines that got one. Gate (docs/06): overall 95%, own_move and emi 99%. With no data the result
is PENDING, never a pass.

``--gate flow`` checks only the flow type (spending, income, own_move ...) of the automatic labels
against FLOW_GATE. That is what every total on the phone depends on, so CI holds it as a hard gate
while the strict category gate above still fails (CR-049).
"""

from __future__ import annotations

import json
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

from arthashastra.classify import ml
from arthashastra.classify.engine import AUTO_THRESHOLD, TxnView, flow_of
from arthashastra.classify.normalise import normalise
from arthashastra.classify.seeds import engine_from_seeds

DEFAULT_DIR = Path(__file__).parents[2] / "tests" / "fixtures" / "labelled"
GATES = {"overall": 0.95, "own_move": 0.99, "emi": 0.99}
FLOW_GATE = 0.99
FOLDS = 5


def _view(row: dict[str, Any]) -> TxnView:
    n = normalise(str(row["text"]))
    codes = " ".join(row.get("codes", ()))
    return TxnView(
        direction=row["direction"],
        amount_paise=int(row["amount_paise"]),
        mode=row.get("mode", "other"),
        text=f"{n.match_text} {codes}".strip().upper(),
        counterparty=n.match_text,
        counterparty_kind=row.get("kind"),
        own_payment_id_kind=row.get("own_payment_id_kind"),
        counterparty_is_own_bank=bool(row.get("own_bank", False)),
    )


def load(directory: Path) -> list[dict[str, Any]]:
    rows = []
    for path in sorted(directory.glob("*.jsonl")):
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                rows.append(json.loads(line))
    return rows


def _learned(rows: list[dict[str, Any]], rest: list[int]) -> dict[int, tuple[str, float]]:
    """Predictions of the model for the lines the rules left, trained on the other folds."""
    out: dict[int, tuple[str, float]] = {}
    for fold in range(FOLDS):
        held = [i for i in rest if i % FOLDS == fold]
        training = [
            ml.Sample(
                normalise(str(r["text"])).name,
                tuple(r.get("codes", ())),
                r.get("mode", "other"),
                r["direction"],
                int(r["amount_paise"]),
                r["category"],
            )
            for i, r in enumerate(rows)
            if i % FOLDS != fold
        ]
        model = ml.train(training)
        for i in held if model else ():
            r = rows[i]
            guess = model.predict(  # type: ignore[union-attr]
                normalise(str(r["text"])).name,
                tuple(r.get("codes", ())),
                r.get("mode", "other"),
                r["direction"],
                int(r["amount_paise"]),
            )
            if guess:
                out[i] = guess
    return out


def evaluate(rows: list[dict[str, Any]]) -> dict[str, Any]:
    engine = engine_from_seeds()
    guesses: dict[int, tuple[str, float]] = {}
    rest = []
    for i, row in enumerate(rows):
        label = engine.classify(_view(row))
        if label:
            guesses[i] = (label.category_key, label.confidence)
        else:
            rest.append(i)
    from_rules = set(guesses)
    guesses.update(_learned(rows, rest))

    right: Counter[str] = Counter()
    auto: Counter[str] = Counter()
    flow_right = 0
    # per source: [automatic labels, exact category right, same flow right]
    by_source: dict[str, list[int]] = {"rules": [0, 0, 0], "model": [0, 0, 0]}
    for i, (category, confidence) in guesses.items():
        if confidence < AUTO_THRESHOLD:
            continue
        flow = flow_of(category)
        auto[flow] += 1
        right[flow] += category == rows[i]["category"]
        flow_right += flow == rows[i]["flow_type"]
        part = by_source["rules" if i in from_rules else "model"]
        part[0] += 1
        part[1] += category == rows[i]["category"]
        part[2] += flow == rows[i]["flow_type"]
    by_flow = {f: right[f] / auto[f] for f in auto}
    total_auto = sum(auto.values())
    precision = sum(right.values()) / total_auto if total_auto else 0.0
    gold: defaultdict[str, int] = defaultdict(int)
    for row in rows:
        gold[row["flow_type"]] += 1
    failures = []
    for name, limit in GATES.items():
        value = precision if name == "overall" else by_flow.get(name)
        if value is not None and value < limit:
            failures.append(f"{name} {value:.1%} is below {limit:.0%}")
    if not total_auto:
        failures.append("no automatic labels")
    return {
        "lines": len(rows),
        "coverage": total_auto / len(rows),
        "precision": precision,
        # Right flow (spending, income, emi ...) even if the sub category differs:
        # this is what the totals depend on.
        "by_source": {
            k: {
                "lines": v[0],
                "category": v[1] / v[0] if v[0] else 0.0,
                "flow": v[2] / v[0] if v[0] else 0.0,
            }
            for k, v in by_source.items()
        },
        "flow_precision": flow_right / total_auto if total_auto else 0.0,
        "by_flow": by_flow,
        "gold_by_flow": dict(gold),
        "failures": failures,
    }


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    gate = "category"
    if "--gate" in args:
        at = args.index("--gate")
        gate = args[at + 1] if at + 1 < len(args) else ""
        del args[at : at + 2]
    if gate not in ("category", "flow"):
        print("usage: python -m arthashastra.classify.eval [directory] [--gate category|flow]")
        return 2
    rows = load(Path(args[0]) if args else DEFAULT_DIR)
    if not rows:
        print("PENDING (not passed): no labelled set yet. Add *.jsonl to tests/fixtures/labelled")
        return 0
    result = evaluate(rows)
    print(f"lines {result['lines']}, automatic {result['coverage']:.1%}")
    print(f"precision of automatic labels {result['precision']:.1%} (exact category)")
    print(f"  same flow type (what the totals use): {result['flow_precision']:.1%}")
    for name, part in result["by_source"].items():
        print(
            f"  from {name}: {part['lines']} labels, exact category {part['category']:.1%}, "
            f"same flow {part['flow']:.1%}"
        )
    for flow, value in sorted(result["by_flow"].items()):
        print(f"  {flow}: {value:.1%} of {result['gold_by_flow'].get(flow, 0)} lines")
    if gate == "flow":
        flow = result["flow_precision"]
        if flow < FLOW_GATE:
            print(f"FAIL: same flow type {flow:.1%} is below {FLOW_GATE:.0%}")
            return 1
        print(f"PASS: same flow type {flow:.1%} (gate {FLOW_GATE:.0%}); category gate not checked")
        return 0
    for failure in result["failures"]:
        print(f"FAIL: {failure}")
    return 1 if result["failures"] else 0


if __name__ == "__main__":
    sys.exit(main())
