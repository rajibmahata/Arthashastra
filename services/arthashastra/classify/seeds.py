"""An engine built from the seed files, without a database: for tests and ``make accuracy``."""

from __future__ import annotations

from arthashastra.classify.engine import Directory, DirEntry, Engine, EngineRule
from arthashastra.db.seed import SeedData, load_seed_files


def engine_from_seeds(data: SeedData | None = None) -> Engine:
    data = data or load_seed_files()
    rules = [
        EngineRule(r.key, r.layer, r.priority, r.conditions, r.flow_type, r.category)
        for r in data.rules
    ]
    directory = Directory(
        DirEntry(m.key, m.pattern, m.name, m.kind, m.category) for m in data.merchants
    )
    return Engine(rules, directory)
