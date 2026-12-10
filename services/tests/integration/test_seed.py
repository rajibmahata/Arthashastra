"""Seed loader: idempotent, versioned, deactivates removed entries, never touches user rows."""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from typing import Any

import psycopg
import pytest
from psycopg import errors
from uuid_utils.compat import uuid7

from arthashastra.config import Settings
from arthashastra.db.seed import apply_seeds, fixed_id, load_seed_files

from .conftest import AppUser

pytestmark = pytest.mark.integration

TABLES = ("categories", "merchant_directory", "rules")


def _snapshot(conn: psycopg.Connection[Any], where: str) -> dict[str, list[str]]:
    return {
        t: [r[0] for r in conn.execute(f"SELECT x::text FROM {t} x WHERE {where} ORDER BY id")]  # noqa: S608
        for t in TABLES
    }


def test_merchant_directory_takes_no_user_rows_yet(settings: Settings, user: AppUser) -> None:
    with psycopg.connect(settings.conninfo) as conn, pytest.raises(errors.CheckViolation):
        conn.execute(
            "INSERT INTO merchant_directory (id, user_id, pattern, normalized_name, kind) "
            "VALUES (%s, %s, 'MINE SHOP', 'Mine', 'merchant')",
            (uuid7(), user.id),
        )


def test_loads_twice_with_no_change(settings: Settings) -> None:
    data = load_seed_files()
    apply_seeds(settings)
    with psycopg.connect(settings.conninfo) as conn:
        first = _snapshot(conn, "user_id IS NULL")
    again = apply_seeds(settings)
    with psycopg.connect(settings.conninfo) as conn:
        assert _snapshot(conn, "user_id IS NULL") == first
    assert again.changed == 0
    assert len(first["categories"]) == len(data.categories)
    assert len(first["merchant_directory"]) == len(data.merchants)
    assert len(first["rules"]) == len(data.rules)


def test_rows_have_fixed_ids_and_real_references(settings: Settings) -> None:
    apply_seeds(settings)
    with psycopg.connect(settings.conninfo) as conn:
        for key, row_id in conn.execute("SELECT key, id FROM categories WHERE user_id IS NULL"):
            assert row_id == fixed_id("categories", key)
        broken = conn.execute(
            "SELECT r.key FROM rules r LEFT JOIN categories c "
            "ON c.id = (r.action->>'category_id')::uuid "
            "WHERE r.user_id IS NULL AND (c.id IS NULL OR c.flow_type <> r.action->>'flow_type')"
        ).fetchall()
        assert broken == []
        row = conn.execute(
            "SELECT layer, created_by, active, seed_version FROM rules WHERE key = 'sys.cash.atm'"
        ).fetchone()
        assert row == ("structural", "system", True, load_seed_files().rules_version)


def test_removed_entries_are_deactivated_and_can_return(settings: Settings) -> None:
    data = load_seed_files()
    apply_seeds(settings)
    smaller = replace(
        data,
        merchants=data.merchants[1:],
        rules=data.rules[1:],
        merchants_version=data.merchants_version + 1,
    )
    # categories: a spare one is added by one release and dropped by the next
    spare = replace(data.categories[-1], key="refund.spare", name="Spare")
    with_spare = replace(data, categories=(*data.categories, spare))
    apply_seeds(settings, with_spare)
    apply_seeds(settings, smaller)
    check = (
        "SELECT (SELECT active FROM merchant_directory WHERE key = %s), "
        "(SELECT active FROM rules WHERE key = %s), "
        "(SELECT active FROM categories WHERE key = 'refund.spare')"
    )
    keys = (data.merchants[0].key, data.rules[0].key)
    with psycopg.connect(settings.conninfo) as conn:
        assert conn.execute(check, keys).fetchone() == (False, False, False)
    apply_seeds(settings, with_spare)
    with psycopg.connect(settings.conninfo) as conn:
        assert conn.execute(check, keys).fetchone() == (True, True, True)
    apply_seeds(settings)


def test_user_rows_are_never_touched(settings: Settings, user: AppUser) -> None:
    apply_seeds(settings)
    parent = fixed_id("categories", "spending")
    category = uuid7()
    with psycopg.connect(settings.conninfo) as conn:
        conn.execute(
            "INSERT INTO categories (id, user_id, parent_id, level, name, flow_type, is_system) "
            "VALUES (%s, %s, %s, 2, 'Pet care', 'spending', false)",
            (category, user.id, parent),
        )
        conn.execute(
            "INSERT INTO rules (id, user_id, priority, layer, conditions, action, created_by) "
            "VALUES (%s, %s, 1, 'user', %s, %s, 'user')",
            (uuid7(), user.id, json.dumps({"all": []}), json.dumps({"flow_type": "spending"})),
        )
        conn.commit()
        before = _snapshot(conn, "user_id IS NOT NULL")
    apply_seeds(settings)
    apply_seeds(settings, replace(load_seed_files(), merchants=(), rules=()))
    apply_seeds(settings)
    with psycopg.connect(settings.conninfo) as conn:
        assert _snapshot(conn, "user_id IS NOT NULL") == before


def test_concurrent_runs_are_safe(settings: Settings) -> None:
    apply_seeds(settings)
    with psycopg.connect(settings.conninfo) as conn:
        conn.execute("DELETE FROM rules WHERE user_id IS NULL")
        conn.execute("DELETE FROM merchant_directory WHERE user_id IS NULL")
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _: apply_seeds(settings), range(4)))
    data = load_seed_files()
    with psycopg.connect(settings.conninfo) as conn:
        count = conn.execute("SELECT count(*) FROM rules WHERE user_id IS NULL").fetchone()
    assert count == (len(data.rules),)
    # one run inserted, the others waited and then found nothing to do
    assert sorted(r.changed for r in results)[:3] == [0, 0, 0]
