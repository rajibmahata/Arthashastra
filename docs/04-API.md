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
| POST | /auth/totp/verify | -> access token (15 min) + refresh cookie; returns `dk_by_password` blob. The one Play review account may send `REVIEW_CODE` instead (decision 013) |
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
| POST | /process/statement | multipart file + password? + bank hint + rules_snapshot | Rows (parsed + classified), plus `account_hint` {bank, last4, kind} read from the statement header (CR-028). Only the bank name and the last 4 digits ever leave the parser A file holding several accounts (savings and a loan) returns the one with the most lines, plus `other_sections` and `other_lines` counting what was left out. A table whose column names are not text is read from the data, and the debit and credit columns are only trusted when the running balance proves them. Form `card` reads amounts without Dr or Cr as purchases (the answer says in `card` how it was read). Form `section` (0 first) reads another account of the same file. |
| POST | /process/cas | multipart file + password | Instruments, holdings, investment transactions, `checks` (each total the statement prints against what was read, integer paise) |
| POST | /process/excel | multipart file (any sheet format) + password? + mapping? | Column proposal, or mapped rows with `kind` (also `loan`, with `emi_paise`) and `unread_sheets` |
| POST | /process/payments | multipart file + password? | The lines of an own payment list, each with `category_key` when the word for it is known (CR-063) |
| POST | /process/detect | multipart file + password? | `{kind}`: statement, cas, payments or assets |
| POST | /process/classify | `{transactions:[minimal fields], rules_snapshot}` | Labels with rule_id and confidence |
| POST | /ml/train | `{examples:[{text, mode, amount_bucket, label}]}` | `{weights, vocab, eval_accuracy}` |
| POST | /llm/proxy | `{purpose, masked_prompt, schema?}` | Model output; 403 if LLM disabled or cap reached |
| GET | /reference/{categories,merchants,rules,codes} | | Versioned public reference data |
| GET | /health | | Liveness, DB |

Refused files (422, or 413 for the size) name the reason in the problem type: `password-required`, `wrong-password`, `unsupported-file`, `picture-file`, `scanned-pdf`, `no-direction`, `no-section`, `missing-column`, `unreadable-statement`, `file-too-large`. Nothing is imported from a refused file.

## Inbox and iPhone Shortcut (M13)
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| PUT | /inbox/key | user | Registers the 32 byte inbox public key (base64). The private half is derived from the Data Key on the devices |
| POST | /shortcut/sms | device token (platform ios or any) | Body sender, body, received_at. Parsed in memory like /process/sms, sealed to the inbox key, stored as ciphertext. Returns queued, duplicate, filtered, ignored or failed_queued. 409 if no inbox key yet. 16 KB cap. Nothing readable stored or logged |
| GET | /inbox | user | Up to 100 sealed items, oldest first, and `more` |
| POST | /inbox/ack | user | Deletes the listed ids (only the caller own). Items also expire after 14 days |

## Rate limits (slowapi)

prelogin/login 5/min per IP; recovery 3/hour per email; process 60/min per device; sync 120/min per device; llm 30/hour per user.
