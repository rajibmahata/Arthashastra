"""AC5.2: every code has a mode or none, and a plain meaning."""

from __future__ import annotations

import re
from pathlib import Path

from arthashastra.db.models import MODES
from arthashastra.parsers.sms.codes import CODES, extract_codes, mode_for

DOC = Path(__file__).parents[3] / "docs" / "06-CLASSIFICATION-RULES.md"


def documented_codes() -> set[str]:
    """The first column of the short-code table of docs/06."""
    section = DOC.read_text(encoding="utf-8").split("## Bank short-code dictionary")[1]
    rows = section.split("\n## ")[0].splitlines()[4:]
    cells = [row.split("|")[1] for row in rows if row.startswith("|")]
    return {code.strip() for cell in cells for code in cell.split(",")}


def test_short_codes() -> None:
    assert documented_codes() <= set(CODES)
    for code, entry in CODES.items():
        assert entry.mode is None or entry.mode in MODES, code
        assert entry.meaning and not re.search(r"['\u2019]", entry.meaning), code


def test_each_documented_code_is_found_in_a_message() -> None:
    for code in documented_codes():
        assert code in extract_codes(f"Rs 10 {code} A/c XX1234"), code


def test_only_listed_words_come_out_of_a_message() -> None:
    found = extract_codes("Rs 10 paid to RAKESH 9812345678 UPI. PRAN 110012345678 SI due")
    assert set(found) == {"UPI", "PRAN", "SI"}
    assert extract_codes("E-CHALLAN paid. Please see si unit") == ["E-CHALLAN"]


def test_mode_order() -> None:
    assert mode_for(["UPI", "ATM"]) == "atm"
    assert mode_for(["MANDATE", "UPI"]) == "upi"
    assert mode_for(["MANDATE"]) == "nach"
    assert mode_for([]) == "other"
