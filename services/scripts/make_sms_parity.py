"""Writes fixtures/sms-parse-parity.json: each tested SMS and what the Python reader reads.

The phone reader (packages/core/src/sms) must give the same answer for each one
(test/sms-parse.test.ts). Run from services/: python scripts/make_sms_parity.py
(tests/unit/test_sms_parity_fixture.py fails when the file is stale).
"""

from __future__ import annotations

import importlib
import json
from datetime import datetime
from pathlib import Path

from arthashastra.parsers.sms.parse import Ignored, ParsedSms, parse_sms

ROOT = Path(__file__).parents[2]
OUT = ROOT / "fixtures" / "sms-parse-parity.json"
RECEIVED = "2026-12-15T10:15:30+05:30"


def bodies() -> list[tuple[str, str]]:
    found: dict[str, str] = {}
    corpus = importlib.import_module("tests.unit.test_sms_bank_corpus")
    for case in corpus.CASES:
        found[str(case[1])] = corpus.RECEIVED.isoformat()
    for name in (
        "test_sms_parse_cases",
        "test_sms_payee_fallbacks",
        "test_sms_bank_corpus",
        "test_sms_autopay_and_payee",
    ):
        module = importlib.import_module(f"tests.unit.{name}")
        for fn in vars(module).values():
            for mark in getattr(fn, "pytestmark", []):
                if mark.name != "parametrize":
                    continue
                names = (
                    [n.strip() for n in str(mark.args[0]).split(",")]
                    if isinstance(mark.args[0], str)
                    else list(mark.args[0])
                )
                if "body" not in names:
                    continue
                at = names.index("body")
                for row in mark.args[1]:
                    row = row if isinstance(row, (tuple, list)) else (row,)
                    found.setdefault(str(row[at]), RECEIVED)
    for path in sorted((ROOT / "fixtures" / "sms").glob("*/*.txt")):
        body = path.read_text(encoding="utf-8").partition("\n")[2].strip()
        meta = json.loads(path.with_suffix(".json").read_text(encoding="utf-8"))
        found[body] = meta["received_at"]
    return sorted(found.items())


def read(body: str, received: str) -> dict[str, object]:
    result = parse_sms(body, datetime.fromisoformat(received))
    if isinstance(result, ParsedSms):
        return {
            "status": "parsed",
            "amount_paise": result.amount_paise,
            "direction": result.direction,
            "mode": result.mode,
            "account_last4": result.account_last4,
            "account_kind": result.account_kind,
            "counterparty_raw": result.counterparty_raw,
            "ref_no": result.ref_no,
            "balance_after_paise": result.balance_after_paise,
            "occurred_at": result.occurred_at.isoformat(),
            "codes": list(result.codes),
            "card_type": result.card_type,
        }
    if isinstance(result, Ignored):
        return {"status": "ignored", "reason": result.reason}
    return {"status": "failed", "reason": result.reason}


def build() -> str:
    cases = [{"body": b, "received_at": r, "expected": read(b, r)} for b, r in bodies()]
    return json.dumps(cases, indent=1, ensure_ascii=False) + "\n"


if __name__ == "__main__":
    OUT.write_text(build(), encoding="utf-8")
    print(f"{OUT}: {len(json.loads(OUT.read_text(encoding='utf-8')))} messages")
