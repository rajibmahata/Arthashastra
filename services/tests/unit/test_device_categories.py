"""The system categories on the device (packages/core) are the seed file of the server."""

from __future__ import annotations

import json
import re
from pathlib import Path

from arthashastra.db.seed import load_seed_files

TS = (
    Path(__file__).parents[3] / "packages" / "core" / "src" / "agents" / "categories.ts"
).read_text(encoding="utf-8")


def test_device_categories_match_the_seed_file() -> None:
    data = load_seed_files()
    version = re.search(r"CATEGORIES_VERSION = (\d+)", TS)
    assert version is not None and int(version.group(1)) == data.categories_version
    rows = [json.loads(m) for m in re.findall(r"^  (\[.*\]),$", TS, re.MULTILINE)]
    expected = [[c.key, c.parent, c.level, c.name, c.flow_type, c.sort] for c in data.categories]
    assert rows == expected
