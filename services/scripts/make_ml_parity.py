"""Rebuilds fixtures/ml-parity.json: a tiny model trained on invented payees, its exported weights,
and what scikit-learn predicts for a few texts. The Python reference check and the phone's
TypeScript inference must both reproduce these numbers (AC7.6).

    cd services && uv run python scripts/make_ml_parity.py
"""

from __future__ import annotations

import json
import warnings
from pathlib import Path

from arthashastra.classify import ml

FOOD, GROCERY, MEDICAL = "spending.food_and_dining", "spending.groceries", "spending.health"
NAMES = {
    FOOD: [
        "TASTY BITES",
        "HOTEL SAGAR",
        "DOSA CORNER",
        "CHAI POINT",
        "PUNJABI DHABA",
        "SWEET HOUSE",
    ],
    GROCERY: ["FRESH MART", "SAI KIRANA STORE", "LAKSHMI PROVISION STORE", "GREEN VEG CORNER"],
    MEDICAL: ["CITY MEDICALS", "SRI SAI PHARMA", "LIFELINE DIAGNOSTICS", "DR RAO CLINIC"],
}
CASES = [
    ("TASTY BITES", ["UPI"], "upi", "debit", 3),
    (
        "NEW KIRANA STORE",
        ["UPI"],
        "upi",
        "debit",
        3,
    ),  # a shop never seen: carried by the word KIRANA
    ("RAJESH MEDICALS", ["UPI"], "upi", "debit", 2),  # likewise MEDICALS
    ("HOTEL SUNRISE", ["UPI"], "upi", "debit", 3),
    ("DOSA CORNER 9", ["UPI"], "upi", "debit", 3),
]
OUT = Path(__file__).parents[2] / "fixtures" / "ml-parity.json"


def main() -> None:
    warnings.filterwarnings("ignore")
    samples = [
        ml.Sample(f"{name} {i}", ("UPI",), "upi", "debit", 20_000 + i, category)
        for category, names in NAMES.items()
        for name in names
        for i in (1, 2)
    ]
    model = ml.train(samples)
    if model is None:
        raise SystemExit("too few samples to train")
    cases = []
    for name, codes, mode, direction, bucket in CASES:
        amount = 10 ** (bucket - 1) * 100
        category, probability = model.predict(name, codes, mode, direction, amount)  # type: ignore[misc]
        cases.append(
            {
                "name": name,
                "codes": codes,
                "mode": mode,
                "direction": direction,
                "amount_bucket": bucket,
                "expected": category,
                "probability": probability,
                "features": ml.features_for_bucket(name, codes, mode, direction, bucket),
            }
        )
    OUT.write_text(
        json.dumps({"weights": ml.export_weights(model), "cases": cases}, indent=1) + "\n",
        encoding="utf-8",
    )
    print(f"{len(samples)} samples, {len(cases)} cases, {OUT.stat().st_size} bytes")


if __name__ == "__main__":
    main()
