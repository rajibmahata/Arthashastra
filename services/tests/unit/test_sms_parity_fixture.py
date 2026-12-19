"""fixtures/sms-parse-parity.json is what the Python reader says; the phone reader must agree.

If this fails, run `python scripts/make_sms_parity.py` from services/ and commit the file. The
TypeScript test (packages/core/test/sms-parse.test.ts) then checks the phone reader against it.
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).parents[3]
sys.path.insert(0, str(ROOT / "services"))


def test_parity_fixture_is_current() -> None:
    from scripts.make_sms_parity import OUT, build  # type: ignore[import-not-found]

    assert OUT.read_text(encoding="utf-8") == build()
