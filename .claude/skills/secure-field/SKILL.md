---
name: secure-field
description: Handle keys, encryption and sensitive data in Arthashastra - password derivation, Data Key wrapping, sync record encryption, admin recovery sealing, masking before LLM, and keeping secrets out of logs.
---
# Handle keys and sensitive data

1. Read docs/12-LOCAL-FIRST-KEYS-AND-SYNC.md section 3 and docs/07-SECURITY.md.
2. Use only the crypto modules: `packages/core/crypto` (TypeScript) and `services/arthashastra/security/crypto.py` / `tools/recover` (Python). Never call libsodium directly elsewhere.
3. Password -> `deriveKeys(password, salt, params)` -> `{authKey, wrapKey}`. Only authKey is sent. Never log or persist either.
4. DK -> `wrapWithPassword`, `sealToAdmin`, `wrapWithCode`, `wrapWithPasskeyPrf`. Server stores the blobs as bytes.
5. Sync records -> `encryptRecord(dk, record, ad)`; AD = user_id + device_id.
6. Any change to a crypto function must update `fixtures/crypto-vectors.json` and pass the vector tests in both languages.
7. Financial data must never be added to server requests other than /process/* (transient) and /llm/proxy (masked).
8. Before any LLM call: `maskForLlm()` on device; server re-checks with `security.masking.assert_masked()`. Add a property-based test if you add a field.
9. Add new secret field names to the log redaction lists (structlog on server, logger on client).
