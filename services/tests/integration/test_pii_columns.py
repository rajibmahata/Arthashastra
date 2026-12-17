"""ACS.1: no PII column is stored in plain text (schema scan).

Every text, bytea and JSON column in the database must be on the explicit list below. A new
column that is not listed fails this test, so whoever adds it has to classify it.
"""

from __future__ import annotations

import psycopg
import pytest
from sqlalchemy import LargeBinary, String, Text
from sqlalchemy.dialects.postgresql import JSONB

from arthashastra.db.models import Base, User
from arthashastra.security.crypto import decrypt

from .conftest import AppUser, make_settings

pytestmark = pytest.mark.integration

# kind: enc = AES-256-GCM ciphertext under the server master key (account data only), hmac =
# HMAC search key, hash = one-way hash, opaque = ciphertext the server cannot open (device
# keys), safe = no personal data (reason given). No column may hold financial data (AC-P2).
COLUMNS: dict[str, tuple[str, str]] = {
    "alembic_version.version_num": ("safe", "migration id"),
    "users.email_enc": ("enc", ""),
    "users.email_hmac": ("hmac", ""),
    "users.password_hash": ("hash", "argon2id"),
    "users.totp_secret_enc": ("enc", ""),
    "users.wrapped_data_key": ("enc", "data key wrapped by MASTER_KEY"),
    "webauthn_credentials.credential_id": ("safe", "random handle from the authenticator"),
    "webauthn_credentials.public_key": ("safe", "public key"),
    "webauthn_credentials.name_enc": ("enc", ""),
    "sessions.refresh_hash": ("hash", "HMAC of refresh token"),
    "sessions.prev_refresh_hash": ("hash", "HMAC of previous refresh token"),
    "sessions.auth_method": ("safe", "enum"),
    "sessions.revoked_reason": ("safe", "enum"),
    "recovery_codes.code_hash": ("hash", "HMAC of recovery code"),
    "devices.name_enc": ("enc", ""),
    "devices.token_hash": ("hash", "HMAC of device token"),
    "inbox_keys.public_key": ("safe", "public key; the private half exists only on the devices"),
    "inbox_items.dedupe_hash": ("hash", "HMAC of the message hash, not reversible"),
    "inbox_items.ciphertext": (
        "opaque",
        "sealed to the user inbox public key; the server cannot open it",
    ),
    "audit_log.actor": ("safe", "enum"),
    "audit_log.action": ("safe", "enum"),
    "audit_log.entity": ("safe", "table name"),
    "audit_log.detail": ("safe", "passes the log redaction list (security.audit)"),
    "audit_log.ip_hmac": ("hmac", ""),
    "users.kdf_salt": ("safe", "random salt, public by design (prelogin)"),
    "users.kdf_params": ("safe", "Argon2id cost numbers"),
    "users.recovery_mode": ("safe", "enum"),
    "users.role": ("safe", "enum"),
    "users.status": ("safe", "enum"),
    "devices.platform": ("safe", "enum"),
    "wrapped_keys.kind": ("safe", "enum or passkey credential id"),
    "wrapped_keys.blob": ("opaque", "Data Key locked on the device; the server cannot open it"),
    "sync_records.ciphertext": ("opaque", "change record encrypted with the Data Key"),
    "sync_pushes.idempotency_key": ("safe", "random key chosen by the device"),
    "sync_snapshots.ciphertext": ("opaque", "snapshot encrypted with the Data Key"),
    "recovery_requests.status": ("safe", "enum"),
    "email_codes.purpose": ("safe", "enum"),
    "email_codes.code_hash": ("hash", "HMAC of the 6 digit code"),
}
SUFFIX = {"enc": "_enc", "hmac": "_hmac", "hash": "_hash"}
EXCEPTIONS = {"users.wrapped_data_key"}  # encrypted, but named after what it holds
LIBRARY_PREFIXES: tuple[str, ...] = ()

_SCAN = """
SELECT c.table_name || '.' || c.column_name
FROM information_schema.columns c
JOIN information_schema.tables t
  ON t.table_schema = c.table_schema AND t.table_name = c.table_name
WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
  AND c.data_type IN ('text', 'character varying', 'character', 'bytea', 'json', 'jsonb',
                      'ARRAY', 'USER-DEFINED', 'xml')
"""


def test_listed_columns_follow_naming() -> None:
    for col, (kind, _) in COLUMNS.items():
        if kind in SUFFIX and col not in EXCEPTIONS:
            assert col.endswith(SUFFIX[kind]), col


def test_model_columns_are_listed() -> None:
    found = {
        f"{t.name}.{c.name}"
        for t in Base.metadata.tables.values()
        for c in t.columns
        if isinstance(c.type, String | Text | LargeBinary | JSONB)
    }
    assert found - COLUMNS.keys() == set(), "classify new columns in COLUMNS"


def test_no_stale_entries(migrated: str) -> None:
    """The list names real columns only, so a renamed column cannot leave its entry behind."""
    with psycopg.connect(make_settings(migrated).conninfo) as conn:
        found = {row[0] for row in conn.execute(_SCAN).fetchall()}
    assert COLUMNS.keys() - found == set()


def test_pii_columns_encrypted(migrated: str) -> None:
    conninfo = make_settings(migrated).conninfo
    with psycopg.connect(conninfo) as conn:
        found = {row[0] for row in conn.execute(_SCAN).fetchall()}
    found = {c for c in found if not c.startswith(LIBRARY_PREFIXES)}
    unlisted = found - COLUMNS.keys()
    assert unlisted == set(), f"unclassified text/bytea/json columns: {sorted(unlisted)}"
    # The users table must exist, so the scan really ran against the M1 schema.
    assert "users.email_enc" in found


async def test_stored_values_are_ciphertext(migrated: str, user: AppUser) -> None:
    """The stored email and TOTP secret are not readable and decrypt only for their column."""
    from arthashastra.security.crypto import CryptoError, Keys

    settings = make_settings(migrated)
    keys = Keys.from_settings(settings)
    with psycopg.connect(settings.conninfo) as conn:
        row = conn.execute(
            "SELECT email_enc, totp_secret_enc, wrapped_data_key, key_version, password_hash "
            "FROM users WHERE id = %s",
            (user.id,),
        ).fetchone()
    assert row is not None
    email_enc, totp_enc, wrapped, version, pw_hash = row
    for blob in (email_enc, totp_enc):
        assert user.email.encode() not in blob and user.totp_secret.encode() not in blob
    assert pw_hash.startswith("$argon2id$") and user.password not in pw_hash
    dk = keys.unwrap(wrapped, version=version, user_id=user.id)
    assert decrypt(dk, email_enc, column="users.email_enc") == user.email.strip().lower()
    assert decrypt(dk, totp_enc, column="users.totp_secret_enc") == user.totp_secret
    with pytest.raises(CryptoError):
        decrypt(dk, email_enc, column="users.totp_secret_enc")
    assert User.__tablename__ == "users"


FINANCIAL_WORDS = (
    "amount", "balance", "merchant", "counterparty", "holding", "units", "nav", "narration",
    "category", "transaction", "folio", "isin", "paise", "debit", "credit",
)  # fmt: skip


def test_no_financial_column_in_the_schema(migrated: str) -> None:
    """AC-P2: no table or column of the server database names financial data."""
    with psycopg.connect(make_settings(migrated).conninfo) as conn:
        rows = conn.execute(
            "SELECT table_name || '.' || column_name FROM information_schema.columns "
            "WHERE table_schema = 'public'"
        ).fetchall()
    bad = [r[0] for r in rows if any(w in r[0] for w in FINANCIAL_WORDS)]
    assert bad == [], bad
