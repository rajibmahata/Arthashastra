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

# kind: enc = AES-256-GCM ciphertext, hmac = HMAC search key, hash = one-way hash,
# safe = no personal data (reason given).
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
    "audit_log.actor": ("safe", "enum"),
    "audit_log.action": ("safe", "enum"),
    "audit_log.entity": ("safe", "table name"),
    "audit_log.detail": ("safe", "passes the log redaction list (security.audit)"),
    "audit_log.ip_hmac": ("hmac", ""),
    # M2
    "accounts.last4_enc": ("enc", ""),
    "accounts.display_name_enc": ("enc", ""),
    "payment_ids.value_enc": ("enc", ""),
    "raw_events.body_enc": ("enc", ""),
    "uploads.filename_enc": ("enc", ""),
    "counterparties.name_enc": ("enc", ""),
    "counterparties.display_alias_enc": ("enc", ""),
    "transactions.notes_enc": ("enc", ""),
    "holdings.folio_enc": ("enc", ""),
    "other_assets.name_enc": ("enc", ""),
    "push_subscriptions.endpoint_enc": ("enc", ""),
    "push_subscriptions.p256dh_enc": ("enc", ""),
    "push_subscriptions.auth_enc": ("enc", ""),
    "chat_messages.content_enc": ("enc", ""),
    "chat_messages.tool_calls_enc": ("enc", ""),
    "accounts.last4_hmac": ("hmac", ""),
    "payment_ids.value_hmac": ("hmac", ""),
    "raw_events.body_hmac": ("hmac", ""),
    "counterparties.name_hmac": ("hmac", ""),
    "counterparties.normalized_hmac": ("hmac", ""),
    "transactions.ref_no_hmac": ("hmac", ""),
    "transactions.codes": ("safe", "words of a fixed list, parsers/sms/codes.py"),
    "holdings.folio_hmac": ("hmac", ""),
    "investment_txns.folio_hmac": ("hmac", ""),
    "push_subscriptions.endpoint_hmac": ("hmac", ""),
    "accounts.kind": ("safe", "enum"),
    "accounts.institution": ("safe", "bank or wallet name; 5 digits in a row refused"),
    "payment_ids.kind": ("safe", "enum"),
    "raw_events.source": ("safe", "enum"),
    "raw_events.sender": ("safe", "bank sender header from the allowlist (M3)"),
    "raw_events.status": ("safe", "enum"),
    "raw_events.error": ("safe", "error code, format checked by the database"),
    "uploads.kind": ("safe", "enum"),
    "uploads.sha256": ("safe", "digest of the uploaded file bytes"),
    "uploads.status": ("safe", "enum"),
    "uploads.error": ("safe", "error code, format checked by the database"),
    "counterparties.kind": ("safe", "enum"),
    "transactions.direction": ("safe", "enum"),
    "transactions.mode": ("safe", "enum"),
    "transactions.flow_type": ("safe", "enum"),
    "transactions.rule_id": ("safe", "rule key or model version, format checked"),
    "transactions.label_source": ("safe", "enum"),
    "transactions.status": ("safe", "enum"),
    "categories.key": ("safe", "seed key, system rows only"),
    "categories.name": ("safe", "category, merchant or instrument name, never a person"),
    "categories.flow_type": ("safe", "enum"),
    "rules.key": ("safe", "seed key, system rows only"),
    "rules.layer": ("safe", "enum"),
    "rules.conditions": ("safe", "operators, ids and HMACs, never free text names (D3)"),
    "rules.action": ("safe", "flow type and category id"),
    "rules.created_by": ("safe", "enum"),
    "merchant_directory.key": ("safe", "seed key, system rows only"),
    "merchant_directory.pattern": ("safe", "business name, never a person"),
    "merchant_directory.normalized_name": ("safe", "business name, never a person"),
    "merchant_directory.kind": ("safe", "enum"),
    "recurring_series.kind": ("safe", "enum"),
    "recurring_series.interval": ("safe", "enum"),
    "loans.lender": ("safe", "institution name; 5 digits in a row refused"),
    "loans.source": ("safe", "enum"),
    "instruments.isin": ("safe", "public security id"),
    "instruments.amfi_code": ("safe", "public scheme code"),
    "instruments.name": ("safe", "public scheme or security name"),
    "instruments.kind": ("safe", "enum"),
    "holdings.source": ("safe", "enum"),
    "investment_txns.kind": ("safe", "enum"),
    "investment_txns.direction": ("safe", "enum"),
    "other_assets.kind": ("safe", "enum"),
    "other_assets.source": ("safe", "enum"),
    "alerts.kind": ("safe", "alert code"),
    "alerts.ref_table": ("safe", "table or agent name"),
    "alerts.payload": ("safe", "ids, numbers, dates and agent names only (D3)"),
    "alerts.status": ("safe", "enum"),
    "chat_messages.role": ("safe", "enum"),
    "llm_usage.purpose": ("safe", "enum"),
    "ml_models.blob_enc": ("encrypted", "model of one user, AES-GCM"),
    "settings.key": ("safe", "setting name"),
    "settings.value": ("safe", "ids, amounts and dates only (D3)"),
}
SUFFIX = {"enc": "_enc", "hmac": "_hmac", "hash": "_hash"}
EXCEPTIONS = {"users.wrapped_data_key"}  # encrypted, but named after what it holds
# Library-owned queue tables; job arguments carry ids only (docs/05).
LIBRARY_PREFIXES = ("procrastinate_",)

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
