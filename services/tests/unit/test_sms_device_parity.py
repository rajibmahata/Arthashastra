"""The phone filter (packages/core) and this server filter must agree.

Both are run against fixtures/sms-filter-cases.json (TypeScript side: test/sms-filter.test.ts),
and the header list of the phone is checked against senders.py.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from arthashastra.parsers.sms.filter import bank_header, is_otp, is_scam
from arthashastra.parsers.sms.senders import BANK_HEADERS, INSTITUTION_WORDS

ROOT = Path(__file__).parents[3]
CASES = json.loads((ROOT / "fixtures" / "sms-filter-cases.json").read_text(encoding="utf-8"))
SCAM = json.loads((ROOT / "fixtures" / "sms-scam-cases.json").read_text(encoding="utf-8"))
HEADERS_TS = (ROOT / "packages" / "core" / "src" / "agents" / "sms-headers.ts").read_text(
    encoding="utf-8"
)


@pytest.mark.parametrize("case", CASES["senders"], ids=lambda c: c["sender"] or "empty")
def test_sender_cases(case: dict[str, str | None]) -> None:
    assert bank_header(str(case["sender"])) == case["header"]


@pytest.mark.parametrize("case", CASES["bodies"], ids=lambda c: c["body"][:30])
def test_body_cases(case: dict[str, object]) -> None:
    assert is_otp(str(case["body"])) is case["otp"]


def test_phone_header_list_is_the_server_list() -> None:
    listed = re.search(r"new Set\(\[(.*?)\]\)", HEADERS_TS, re.DOTALL)
    assert listed is not None
    assert set(re.findall(r'"([A-Z0-9]{6})"', listed.group(1))) == set(BANK_HEADERS)


def test_phone_institution_words_are_the_server_words() -> None:
    for header, words in INSTITUTION_WORDS.items():
        match = re.search(rf"^  {header}: (\[.*\]),$", HEADERS_TS, re.MULTILINE)
        assert match is not None, header
        assert tuple(json.loads(match.group(1))) == words


@pytest.mark.parametrize("case", SCAM, ids=lambda c: c["body"][:40])
def test_scam_cases(case: dict[str, object]) -> None:
    assert is_scam(str(case["body"])) is case["scam"]


def test_real_bank_alerts_in_the_otp_cases_are_never_scams() -> None:
    """The genuine alerts the OTP cases already carry (a debit, a card spend) must pass."""
    real = [c["body"] for c in CASES["bodies"] if not c["otp"] and "debited" in c["body"].lower()]
    assert real
    assert not [b for b in real if is_scam(b)]
