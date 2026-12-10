"""Every list filter of docs/04 is served by an index (EXPLAIN on 10k rows)."""

from __future__ import annotations

from typing import Any

import psycopg
import pytest

from arthashastra.config import Settings
from arthashastra.db.seed import apply_seeds, fixed_id

from .conftest import UserFactory

pytestmark = pytest.mark.integration

_DATA = (
    """
    INSERT INTO accounts (id, user_id, kind, institution)
    SELECT gen_random_uuid(), %(u)s, 'wallet', 'W' || g FROM generate_series(1, 10) g
    """,
    """
    INSERT INTO counterparties (id, user_id, kind, name_enc, name_hmac, normalized_hmac)
    SELECT gen_random_uuid(), %(u)s, 'merchant', ''::bytea, sha256(int4send(g)),
        sha256(int4send(g)) FROM generate_series(1, 200) g
    """,
    """
    INSERT INTO transactions (id, user_id, account_id, occurred_at, amount_paise, direction,
        mode, counterparty_id, ref_no_hmac, flow_type, category_id, confidence, rule_id,
        label_source, status)
    SELECT gen_random_uuid(), %(u)s, a.id,
        timestamptz '2025-01-01' + (g * interval '100 minutes'),
        100 + g, 'debit', 'upi', c.id, sha256(int4send(g)),
        CASE WHEN g %% 20 = 0 THEN 'emi' ELSE 'spending' END,
        CASE WHEN g %% 50 = 0 THEN %(rare)s::uuid ELSE %(common)s::uuid END,
        0.9, 'sys.test', 'directory',
        CASE WHEN g %% 25 = 0 THEN 'needs_review' ELSE 'auto' END
    FROM generate_series(1, 10000) g
    JOIN (SELECT id, row_number() OVER () AS n FROM accounts WHERE user_id = %(u)s) a
        ON a.n = g %% 10 + 1
    JOIN (SELECT id, row_number() OVER () AS n FROM counterparties WHERE user_id = %(u)s) c
        ON c.n = g %% 200 + 1
    """,
    """
    INSERT INTO alerts (id, user_id, kind, due_at, status)
    SELECT gen_random_uuid(), %(u)s, 'due', timestamptz '2025-01-01' + g * interval '1 hour',
        CASE WHEN g %% 50 = 0 THEN 'pending' ELSE 'sent' END FROM generate_series(1, 10000) g
    """,
    """
    INSERT INTO recurring_series (id, user_id, kind, "interval", amount_typical_paise,
        next_due_on, active)
    SELECT gen_random_uuid(), %(u)s, 'bill', 'monthly', 100, date '2025-01-01' + g,
        g %% 20 = 0 FROM generate_series(1, 10000) g
    """,
)

_T = "SELECT * FROM transactions WHERE user_id = %(u)s"
_PAGE = " ORDER BY occurred_at DESC, id DESC LIMIT 50"
QUERIES = {
    "list": _T + _PAGE,
    "month": _T + " AND occurred_at >= '2025-06-01' AND occurred_at < '2025-07-01'" + _PAGE,
    "flow": _T + " AND flow_type = 'emi'" + _PAGE,
    "category": _T + " AND category_id = %(rare)s" + _PAGE,
    "status": _T + " AND status = 'needs_review'" + _PAGE,
    "q_counterparty": _T + " AND counterparty_id = %(cp)s" + _PAGE,
    "review_queue": _T + " AND status = 'needs_review' ORDER BY amount_paise DESC LIMIT 50",
    "dedup_ref": _T + " AND ref_no_hmac = sha256(int4send(77))",
    "alerts": "SELECT * FROM alerts WHERE user_id = %(u)s AND status = 'pending' "
    "ORDER BY due_at LIMIT 50",
    "recurring": "SELECT * FROM recurring_series WHERE user_id = %(u)s AND active "
    "ORDER BY next_due_on LIMIT 50",
}


async def test_list_filters_use_indexes(settings: Settings, make_user: UserFactory) -> None:
    apply_seeds(settings)
    user = await make_user()
    params: dict[str, Any] = {
        "u": user.id,
        "rare": fixed_id("categories", "spending.tax"),
        "common": fixed_id("categories", "spending.other"),
    }
    with psycopg.connect(settings.conninfo) as conn:
        for statement in _DATA:
            conn.execute(statement, params)
        conn.execute("ANALYZE accounts, counterparties, transactions, alerts, recurring_series")
        row = conn.execute(
            "SELECT id FROM counterparties WHERE user_id = %(u)s LIMIT 1", params
        ).fetchone()
        assert row is not None
        params["cp"] = row[0]
        for name, query in QUERIES.items():
            plan = "\n".join(r[0] for r in conn.execute("EXPLAIN " + query, params))
            assert "Index" in plan and "Seq Scan" not in plan, f"{name}:\n{plan}"
        conn.rollback()
