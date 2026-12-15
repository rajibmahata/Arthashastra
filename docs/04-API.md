# 04 - API Surface (FastAPI, /api/v1)

Two kinds of endpoints:
- **Stateless processing** (`/process/*`, `/ml/train`, `/llm/proxy`): input in, result out, nothing persisted, bodies never logged. Middleware disables body logging and the handlers use only in-memory buffers (tested).
- **Account, keys, sync, admin**: store only account data, opaque key blobs and ciphertext.

Money fields are integer paise. Errors are problem+json. OpenAPI is the contract (Schemathesis).

## Auth and keys

| Method | Path | Purpose |
| --- | --- | --- |
| POST | /auth/prelogin | `{email}` -> `{kdf_salt, kdf_params}` (fake but stable values for unknown emails) |
| POST | /auth/signup | email, kdf_salt, kdf_params, auth_key, wrapped keys (password + admin or code), recovery_mode |
| POST | /auth/login | `{email, auth_key}` -> requires TOTP or passkey step |
| POST | /auth/totp/verify | -> access token (15 min) + refresh cookie; returns `dk_by_password` blob |
| POST | /auth/webauthn/register, /auth/webauthn/authenticate | Passkeys for login (+ PRF wrapped key if supported) |
| POST | /auth/refresh, /auth/logout | |
| POST | /keys/password | Change password: new salt, params, auth_key, `dk_by_password` (requires current session + current auth_key) |
| PUT | /keys/{kind} | Store or replace a wrapped key (passkey, code) |
| GET/POST/DELETE | /devices | List, register, revoke devices |

## Recovery

| Method | Path | Purpose |
| --- | --- | --- |
| POST | /recovery/request | `{email}` -> sends email code |
| POST | /recovery/verify | `{email, code}` -> request becomes pending for admin |
| GET | /recovery/status | For the user (pending, approved, done) |
| POST | /auth/temporary-login | Login with temporary password; forces password change |

## Admin (role=admin, TOTP required, audit logged)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | /admin/recovery | List requests |
| POST | /admin/recovery/{id}/approve | Approve after identity check |
| GET | /admin/recovery/{id}/blob | Download `dk_by_admin` (opaque) for the offline tool |
| POST | /admin/recovery/{id}/complete | Upload new salt, params, auth_key, `dk_by_password` produced by `arthashastra-recover` |
| POST | /admin/recovery/{id}/reject | |
| GET | /admin/users | List users (email, status, devices count; no financial data exists) |

## Sync

| Method | Path | Purpose |
| --- | --- | --- |
| POST | /sync/push | `{device_id, idempotency_key, records:[base64 ciphertext]}` max 500 -> assigned seq range |
| GET | /sync/pull?since=&limit= | Ciphertext records after seq |
| PUT | /sync/snapshot | `{upto_seq, ciphertext}`; server prunes older records |
| GET | /sync/snapshot | Latest snapshot |

## Stateless processing

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| POST | /process/sms | `{messages:[{sender, body, received_at}], rules_snapshot, own_ids_hashes}` max 500 | Parsed + classified transactions or parse_failed reasons |
| POST | /process/statement | multipart file + password? + bank hint + rules_snapshot | Rows (parsed + classified) |
| POST | /process/cas | multipart file + password | Instruments, holdings, investment transactions |
| POST | /process/excel | multipart file + mapping? | Column proposal or mapped rows |
| POST | /process/classify | `{transactions:[minimal fields], rules_snapshot}` | Labels with rule_id and confidence |
| POST | /ml/train | `{examples:[{text, mode, amount_bucket, label}]}` | `{weights, vocab, eval_accuracy}` |
| POST | /llm/proxy | `{purpose, masked_prompt, schema?}` | Model output; 403 if LLM disabled or cap reached |
| GET | /reference/{categories,merchants,rules,codes} | | Versioned public reference data |
| GET | /health | | Liveness, DB |

## Rate limits (slowapi)

prelogin/login 5/min per IP; recovery 3/hour per email; process 60/min per device; sync 120/min per device; llm 30/hour per user.
