---
name: secure-field
description: Store, search or display a sensitive field (PII or identifier) in Arthashastra using field encryption, HMAC search keys and masking.
---
# Handle a sensitive field

1. Classify the field with docs/07-SECURITY.md. If it is PII or an identifier, it needs `<name>_enc BYTEA` and, if searched or grouped, `<name>_hmac BYTEA`.
2. Encrypt with `security.crypto.encrypt(data_key, plaintext: str, *, column="table.column") -> bytes` (AES-256-GCM, random 12-byte nonce prefixed, associated data = `table.column`). Decrypt with `decrypt(data_key, blob, *, column=...)`. Get the per-user data key with `security.auth_service.data_key(keys, user)` (unwraps `users.wrapped_data_key` with MASTER_KEY).
3. Search key: `keys.search_key(value, purpose="table.column")` (HMAC-SHA256 over `security.crypto.normalise(value)`; the purpose separates domains). For high-entropy tokens use `keys.token_hash(token, purpose=...)` (not normalised). Never compare plaintext in SQL.
4. Display masked by default: `security.masking.mask_account("xx1234")`, `mask_upi`, `mask_name`.
5. Never log the field; the structlog redaction list is `REDACTED_KEYS` in `services/arthashastra/logging.py` - add the field name there. The same list filters `audit_log.detail`.
6. Before any LLM call, run `security.masking.mask_for_llm(text)` and add a property-based test (hypothesis) proving the field cannot appear in the output.
7. Add the column to `COLUMNS` in `services/tests/integration/test_pii_columns.py` (ACS.1); an unlisted text, bytea or JSON column fails the test.
