---
name: secure-field
description: Store, search or display a sensitive field (PII or identifier) in Arthashastra using field encryption, HMAC search keys and masking.
---
# Handle a sensitive field

1. Classify the field with docs/07-SECURITY.md. If it is PII or an identifier, it needs `<name>_enc BYTEA` and, if searched or grouped, `<name>_hmac BYTEA`.
2. Encrypt with `security.crypto.encrypt(user_key, plaintext: str) -> bytes` (AES-256-GCM, random 12-byte nonce prefixed, associated data = `table.column`). Decrypt with `decrypt`.
3. Search key: `security.crypto.hmac_key(normalise(value))`. Never compare plaintext in SQL.
4. Display masked by default: `security.masking.mask_account("xx1234")`, `mask_upi`, `mask_name`.
5. Never log the field; structlog redaction list lives in `security/logging.py` - add the field name there.
6. Before any LLM call, run `security.masking.mask_for_llm(text)` and add a property-based test (hypothesis) proving the field cannot appear in the output.
7. Add the column to the PII schema scan test so it fails if stored unencrypted.
