"""D8: the database itself stops one user row pointing at another user data. Also the check
constraints that keep money positive, labels provenanced and errors free of text."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from typing import Any

import psycopg
import pytest
from psycopg import errors
from uuid_utils.compat import uuid7

from arthashastra.config import Settings
from arthashastra.db.seed import apply_seeds, fixed_id

from .conftest import AppUser, UserFactory

pytestmark = pytest.mark.integration

Conn = psycopg.Connection[Any]
LABEL = {"flow_type": "spending", "rule_id": "r1", "confidence": 1, "label_source": "user"}


def insert(conn: Conn, table: str, **values: Any) -> uuid.UUID:
    row: dict[str, Any] = {"id": uuid7(), **values}
    cols = ", ".join(f'"{c}"' for c in row)
    marks = ", ".join(["%s"] * len(row))
    conn.execute(f"INSERT INTO {table} ({cols}) VALUES ({marks})", list(row.values()))  # noqa: S608
    out: uuid.UUID = row["id"]
    return out


def account(conn: Conn, user_id: uuid.UUID) -> uuid.UUID:
    return insert(conn, "accounts", user_id=user_id, kind="wallet", institution=uuid7().hex[-3:])


def txn(conn: Conn, user_id: uuid.UUID, **kw: Any) -> uuid.UUID:
    values: dict[str, Any] = {
        "occurred_at": "2026-12-01T10:00:00Z",
        "amount_paise": 100,
        "direction": "debit",
        "mode": "upi",
        "status": "parsed",
        **kw,
    }
    return insert(conn, "transactions", user_id=user_id, **values)


def event(conn: Conn, user_id: uuid.UUID, **kw: Any) -> uuid.UUID:
    values: dict[str, Any] = {
        "source": "sms",
        "body_hmac": uuid7().bytes,
        "received_at": "2026-12-01T10:00:00Z",
        "status": "received",
        **kw,
    }
    return insert(conn, "raw_events", user_id=user_id, **values)


def party(conn: Conn, user_id: uuid.UUID) -> uuid.UUID:
    return insert(
        conn,
        "counterparties",
        user_id=user_id,
        kind="merchant",
        name_enc=b"x",
        name_hmac=uuid7().bytes,
        normalized_hmac=b"n",
    )


def category(conn: Conn, user_id: uuid.UUID, **kw: Any) -> uuid.UUID:
    values: dict[str, Any] = {
        "parent_id": fixed_id("categories", "spending"),
        "level": 2,
        "name": uuid7().hex,
        "flow_type": "spending",
        "is_system": False,
        **kw,
    }
    return insert(conn, "categories", user_id=user_id, **values)


def series(conn: Conn, user_id: uuid.UUID, **kw: Any) -> uuid.UUID:
    return insert(
        conn,
        "recurring_series",
        user_id=user_id,
        kind="rent",
        interval="monthly",
        amount_typical_paise=100,
        **kw,
    )


def refused(conn: Conn, error: type[Exception], fn: Callable[[], object]) -> None:
    with pytest.raises(error), conn.transaction():
        fn()


@pytest.fixture
async def two(settings: Settings, make_user: UserFactory) -> tuple[AppUser, AppUser]:
    apply_seeds(settings)
    return await make_user(), await make_user()


def owned(conn: Conn, user_id: uuid.UUID) -> dict[str, uuid.UUID]:
    """One row of every kind that other rows can point at."""
    return {
        "accounts": account(conn, user_id),
        "counterparties": party(conn, user_id),
        "raw_events": event(conn, user_id),
        "transactions": txn(conn, user_id),
        "recurring_series": series(conn, user_id),
        "categories": category(conn, user_id),
    }


def instrument(conn: Conn, **kw: Any) -> uuid.UUID:
    return insert(conn, "instruments", name="Fund", kind="mf", **kw)


def referencing_rows(
    conn: Conn, user_id: uuid.UUID, refs: dict[str, uuid.UUID]
) -> dict[tuple[str, str], Callable[[], object]]:
    """For every (table, column) that points at user data: insert such a row for ``user_id``."""
    shared = instrument(conn)
    txn_ref = ("account_id", "counterparty_id", "recurring_id", "category_id", "subcategory_id")
    targets = ("accounts", "counterparties", "recurring_series", "categories", "categories")
    rows: dict[tuple[str, str], Callable[[], object]] = {
        ("transactions", column): lambda column=column, target=target: txn(
            conn, user_id, **{column: refs[target]}, **LABEL
        )
        for column, target in zip(txn_ref, targets, strict=True)
    }
    rows |= {
        ("payment_ids", "account_id"): lambda: insert(
            conn,
            "payment_ids",
            user_id=user_id,
            account_id=refs["accounts"],
            kind="upi",
            value_enc=b"x",
            value_hmac=uuid7().bytes,
        ),
        ("transaction_sources", "transaction_id"): lambda: insert(
            conn,
            "transaction_sources",
            user_id=user_id,
            transaction_id=refs["transactions"],
            raw_event_id=event(conn, user_id),
        ),
        ("transaction_sources", "raw_event_id"): lambda: insert(
            conn,
            "transaction_sources",
            user_id=user_id,
            transaction_id=txn(conn, user_id),
            raw_event_id=refs["raw_events"],
        ),
        ("recurring_series", "counterparty_id"): lambda: series(
            conn, user_id, counterparty_id=refs["counterparties"]
        ),
        ("loans", "account_id"): lambda: loan(conn, user_id, account_id=refs["accounts"]),
        ("uploads", "account_id"): lambda: insert(
            conn,
            "uploads",
            user_id=user_id,
            account_id=refs["accounts"],
            kind="statement",
            filename_enc=b"x",
            sha256=b"x",
            status="done",
        ),
        ("investment_txns", "matched_transaction_id"): lambda: investment(
            conn, user_id, shared, matched_transaction_id=refs["transactions"]
        ),
        ("categories", "parent_id"): lambda: category(
            conn, user_id, parent_id=refs["categories"], level=3
        ),
    }
    return rows


def loan(conn: Conn, user_id: uuid.UUID, **kw: Any) -> uuid.UUID:
    values: dict[str, Any] = {"lender": "X", "principal_paise": 1, "emi_paise": 1, **kw}
    return insert(conn, "loans", user_id=user_id, source="manual", **values)


def investment(conn: Conn, user_id: uuid.UUID, instrument_id: uuid.UUID, **kw: Any) -> uuid.UUID:
    values: dict[str, Any] = {
        "date": "2026-12-01",
        "kind": "sip",
        "direction": "debit",
        "units": 1,
        "amount_paise": 100,
        **kw,
    }
    return insert(conn, "investment_txns", user_id=user_id, instrument_id=instrument_id, **values)


_REFERENCES = """
SELECT c.conrelid::regclass::text, a.attname
FROM pg_constraint c
JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
  AND c.confrelid::regclass::text NOT IN ('users', 'instruments')
  AND c.conrelid::regclass::text NOT LIKE 'procrastinate%'
  AND a.attname <> 'user_id'
"""
# system rows only (a check constraint), so there is no second user to attack from
_SYSTEM_ONLY = {("merchant_directory", "category_id")}


def test_cross_user_references_fail(settings: Settings, two: tuple[AppUser, AppUser]) -> None:
    a, b = two[0].id, two[1].id
    fk = errors.ForeignKeyViolation
    with psycopg.connect(settings.conninfo) as conn:
        theirs = owned(conn, a)
        attacks = referencing_rows(conn, b, theirs)
        # every reference the schema has is attacked, so a new one cannot be forgotten
        in_schema = {(t, c) for t, c in conn.execute(_REFERENCES).fetchall()}
        assert in_schema - _SYSTEM_ONLY == set(attacks)
        for attack in attacks.values():
            refused(conn, fk, attack)

        # moving an existing row onto data of another user fails too
        mine = owned(conn, b)
        for column, target in (
            ("account_id", "accounts"),
            ("counterparty_id", "counterparties"),
            ("recurring_id", "recurring_series"),
        ):
            refused(
                conn,
                fk,
                lambda column=column, target=target: conn.execute(
                    f"UPDATE transactions SET {column} = %s WHERE id = %s",  # noqa: S608
                    (theirs[target], mine["transactions"]),
                ),
            )
        refused(
            conn,
            fk,
            lambda: conn.execute(
                "UPDATE transactions SET category_id = %s, flow_type = 'spending', "
                "rule_id = 'r1', confidence = 1, label_source = 'user' WHERE id = %s",
                (theirs["categories"], mine["transactions"]),
            ),
        )
        # a row cannot change hands while it points at the data of its old owner
        txn(conn, a, account_id=theirs["accounts"])
        refused(
            conn,
            fk,
            lambda: conn.execute(
                "UPDATE transactions SET user_id = %s WHERE account_id = %s",
                (b, theirs["accounts"]),
            ),
        )
        refused(
            conn,
            fk,
            lambda: conn.execute(
                "UPDATE categories SET user_id = %s WHERE id = %s", (b, theirs["categories"])
            ),
        )
        # a system directory row cannot point at the category of a user
        refused(
            conn,
            fk,
            lambda: insert(
                conn,
                "merchant_directory",
                key="x_shop",
                pattern="X SHOP",
                normalized_name="X",
                category_id=theirs["categories"],
                kind="merchant",
            ),
        )
        # the owner can, and system categories are open to everyone
        for allowed in referencing_rows(conn, a, theirs).values():
            allowed()
        txn(conn, b, category_id=fixed_id("categories", "spending.cash"), **LABEL)
        conn.rollback()


def test_natural_keys(settings: Settings, two: tuple[AppUser, AppUser]) -> None:
    """Re-running an import cannot create a second copy."""
    a, b = two[0].id, two[1].id
    unique = errors.UniqueViolation
    with psycopg.connect(settings.conninfo) as conn:
        acc = account(conn, a)
        ref = uuid7().bytes
        txn(conn, a, account_id=acc, ref_no_hmac=ref)
        refused(conn, unique, lambda: txn(conn, a, account_id=acc, ref_no_hmac=ref))
        txn(conn, a, account_id=acc, ref_no_hmac=ref, direction="credit")  # reversal
        txn(conn, a, account_id=acc, ref_no_hmac=ref, amount_paise=200)
        txn(conn, a, account_id=account(conn, a), ref_no_hmac=ref)
        for loose in ({"account_id": acc}, {"ref_no_hmac": ref}):
            txn(conn, a, **loose)
            txn(conn, a, **loose)

        fund = instrument(conn, amfi_code="119551")
        refused(conn, unique, lambda: instrument(conn, amfi_code="119551"))
        instrument(conn)
        instrument(conn)  # no code, no clash
        for folio in (None, b"folio-1"):
            investment(conn, a, fund, folio_hmac=folio)
            refused(conn, unique, lambda folio=folio: investment(conn, a, fund, folio_hmac=folio))
        investment(conn, a, fund, folio_hmac=b"folio-2")
        investment(conn, a, fund, folio_hmac=b"folio-1", direction="credit", kind="switch")
        investment(conn, b, fund, folio_hmac=b"folio-1")
        conn.rollback()


def test_raw_body_is_kept_only_while_unparsed(
    settings: Settings, two: tuple[AppUser, AppUser]
) -> None:
    a = two[0].id
    with psycopg.connect(settings.conninfo) as conn:
        for status in ("received", "parse_failed"):
            event(conn, a, status=status, body_enc=b"x")
        for status in ("parsed", "ignored"):
            refused(
                conn,
                errors.CheckViolation,
                lambda status=status: event(conn, a, status=status, body_enc=b"x"),
            )
            event(conn, a, status=status)
        conn.rollback()


def test_check_constraints(settings: Settings, two: tuple[AppUser, AppUser]) -> None:
    a = two[0].id
    check = errors.CheckViolation
    with psycopg.connect(settings.conninfo) as conn:
        for bad in (
            {"amount_paise": 0},
            {"amount_paise": -5},
            {"direction": "out"},
            {"mode": "cash"},
            {"status": "done"},
            {**LABEL, "confidence": 2},
            # a label without provenance is refused (hard rule 4)
            {"flow_type": "spending"},
            {"category_id": fixed_id("categories", "spending.cash")},
            {**LABEL, "rule_id": "paid to Ramesh Kumar"},
        ):
            refused(conn, check, lambda bad=bad: txn(conn, a, **bad))
        refused(conn, check, lambda: event(conn, a, error="Could not parse: Rs 500 to Ramesh"))
        refused(
            conn,
            check,
            lambda: insert(conn, "accounts", user_id=a, kind="wallet", institution="A 123456"),
        )
        refused(
            conn,
            check,
            lambda: insert(conn, "accounts", user_id=a, kind="bank", institution="HDFC"),
        )
        event(conn, a, error="sms.no_template")
        digest = uuid7().bytes
        event(conn, a, body_hmac=digest)
        refused(conn, errors.UniqueViolation, lambda: event(conn, a, body_hmac=digest))
        event(conn, two[1].id, body_hmac=digest)  # unique per user only
        conn.rollback()


def populate(conn: Conn, user_id: uuid.UUID) -> None:
    """At least one row in every table that holds user data, all linked together."""
    refs = owned(conn, user_id)
    for make in referencing_rows(conn, user_id, refs).values():
        make()
    fund = instrument(conn)
    day, now = "2026-12-01", "2026-12-01T10:00:00Z"
    rows: dict[str, dict[str, Any]] = {
        "uploads": {"kind": "cas", "filename_enc": b"x", "sha256": b"x", "status": "done"},
        "rules": {
            "priority": 1,
            "layer": "user",
            "conditions": "{}",
            "action": "{}",
            "created_by": "user",
        },
        "holdings": {
            "instrument_id": fund,
            "units": 1,
            "value_paise": 1,
            "as_of": day,
            "source": "cams",
        },
        "other_assets": {"kind": "fd", "name_enc": b"x", "value_paise": 1, "source": "manual"},
        "alerts": {"kind": "due", "due_at": now, "status": "pending"},
        "push_subscriptions": {
            "endpoint_enc": b"x",
            "endpoint_hmac": uuid7().bytes,
            "p256dh_enc": b"x",
            "auth_enc": b"x",
        },
        "chat_messages": {"session_id": uuid7(), "role": "user", "content_enc": b"x"},
        "llm_usage": {
            "purpose": "chat",
            "input_tokens": 1,
            "output_tokens": 1,
            "cost_micro_usd": 1,
        },
        "ml_models": {"version": 1, "blob_enc": b"x", "labels": 20, "accuracy": 0.9},
        "settings": {"key": "alerts.time", "value": "{}"},
        "devices": {"name_enc": b"x", "token_hash": uuid7().bytes},
        "recovery_codes": {"code_hash": uuid7().bytes},
        "webauthn_credentials": {"credential_id": uuid7().bytes, "public_key": b"x"},
        "sessions": {"refresh_hash": uuid7().bytes, "auth_method": "passkey", "expires_at": now},
    }
    for table, values in rows.items():
        insert(conn, table, user_id=user_id, **values)


def test_deleting_a_user_removes_every_row(
    settings: Settings, two: tuple[AppUser, AppUser]
) -> None:
    a, b = two[0].id, two[1].id
    with psycopg.connect(settings.conninfo) as conn:
        populate(conn, a)
        populate(conn, b)
        # audit_log outlives the user; merchant_directory holds system rows only
        tables = [
            r[0]
            for r in conn.execute(
                "SELECT table_name FROM information_schema.columns WHERE column_name = 'user_id' "
                "AND table_schema = 'public' "
                "AND table_name NOT IN ('audit_log', 'merchant_directory')"
            )
        ]

        def counts(user_id: uuid.UUID) -> dict[str, int]:
            out = {}
            for table in tables:
                row = conn.execute(
                    f"SELECT count(*) FROM {table} WHERE user_id = %s",  # noqa: S608
                    (user_id,),
                ).fetchone()
                assert row is not None
                out[table] = row[0]
            return out

        before, other = counts(a), counts(b)
        assert [t for t, n in before.items() if n == 0] == [], "populate() misses a table"
        categories = conn.execute("SELECT count(*) FROM categories WHERE user_id IS NULL")
        system = categories.fetchone()
        conn.execute("DELETE FROM users WHERE id = %s", (a,))
        assert set(counts(a).values()) == {0}
        assert counts(b) == other  # nothing of the other user went with it
        categories = conn.execute("SELECT count(*) FROM categories WHERE user_id IS NULL")
        assert categories.fetchone() == system
        conn.rollback()


def test_user_id_everywhere_and_no_float_money(migrated: str, settings: Settings) -> None:
    with psycopg.connect(settings.conninfo) as conn:
        missing = conn.execute(
            "SELECT t.table_name FROM information_schema.tables t WHERE t.table_schema = 'public' "
            "AND t.table_type = 'BASE TABLE' AND t.table_name NOT LIKE 'procrastinate%' "
            "AND t.table_name NOT IN ('users', 'alembic_version', 'instruments') AND NOT EXISTS ("
            "SELECT 1 FROM information_schema.columns c WHERE c.table_name = t.table_name "
            "AND c.column_name = 'user_id')"
        ).fetchall()
        floats = conn.execute(
            "SELECT table_name, column_name FROM information_schema.columns "
            "WHERE table_schema = 'public' AND table_name NOT LIKE 'procrastinate%' "
            "AND (data_type IN ('real', 'double precision') "
            "OR (column_name LIKE '%\\_paise' AND data_type <> 'bigint'))"
        ).fetchall()
    assert missing == []
    assert floats == []
