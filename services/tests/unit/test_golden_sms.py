"""AC5.1: every fixture in fixtures/sms parses to its expected JSON.

Only ``synthetic/`` exists so far (made-up messages), so this does not yet prove AC5.1 for any
real bank.
"""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

import pytest

from arthashastra.parsers.sms.filter import bank_header, is_otp
from arthashastra.parsers.sms.parse import Ignored, ParsedSms, ParseFailed, parse_sms

FIXTURES = Path(__file__).parents[3] / "fixtures" / "sms"
CASES = sorted(FIXTURES.glob("*/*.txt"))


def load(path: Path) -> tuple[str, str, dict[str, object]]:
    sender, _, body = path.read_text(encoding="utf-8").partition("\n")
    return sender, body.strip(), json.loads(path.with_suffix(".json").read_text(encoding="utf-8"))


def test_fixtures_exist() -> None:
    assert len(CASES) >= 17


@pytest.mark.parametrize("path", CASES, ids=lambda p: f"{p.parent.name}/{p.stem}")
def test_golden_sms(path: Path) -> None:
    sender, body, case = load(path)
    # A fixture the ingest filter would drop could never reach the parser.
    assert bank_header(sender) and not is_otp(body)
    result = parse_sms(body, datetime.fromisoformat(str(case["received_at"])))
    if "ignored" in case:
        assert result == Ignored(str(case["ignored"]))
        return
    assert isinstance(result, ParsedSms), result
    expected = dict(case["expected"])  # type: ignore[call-overload]
    occurred_at = datetime.fromisoformat(expected.pop("occurred_at"))
    codes = expected.pop("codes")
    assert result.occurred_at == occurred_at
    assert sorted(result.codes) == sorted(codes)
    assert {key: getattr(result, key) for key in expected} == expected


@pytest.mark.parametrize(
    ("body", "reason"),
    [
        ("Dear customer, visit our branch for a new passbook", "no_direction"),
        ("Your account XX1234 was debited. Check the app", "no_amount"),
        ("USD 20.00 spent on Card XX7788 at STEAM", "foreign_currency"),
        ("Rs 500 cashback credited when you shop more", "no_account"),
        ("", "no_direction"),
    ],
)
def test_unknown_formats_fail_without_raising(body: str, reason: str) -> None:
    received = datetime.fromisoformat("2026-12-01T10:15:30+05:30")
    assert parse_sms(body, received) == ParseFailed(reason)
