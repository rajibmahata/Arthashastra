# 07 - Security and Privacy

Goal: a stolen server, database dump or backup reveals nothing useful. No system is unhackable; limit the blast radius at every layer.

## Data classification

| Class | Examples | Handling |
| --- | --- | --- |
| Secret | MASTER_KEY, HMAC_KEY, JWT_KEY, VAPID private key, OpenAI key | Docker secrets, never in git or logs |
| Sensitive PII | PAN, account and card last 4, UPI IDs, payee names, email, phone, folio numbers | AES-256-GCM field encryption + HMAC for lookup |
| Financial | Amounts, dates, categories, balances | Plain columns inside encrypted disk; access only via API |
| Never stored | PDF passwords, full account numbers, personal SMS, OTP SMS, plain passwords, TOTP codes, recovery codes, refresh and device tokens | Rejected or dropped; secrets and tokens kept only as argon2id or HMAC |

## Controls

| Layer | Control | Library / tool |
| --- | --- | --- |
| Phone | Sender allowlist (bank DLT headers like XX-HDFCBK), OTP regex drop, personal SMS never read beyond filter | Android companion code |
| Transport | TLS 1.2+, HSTS, certificate pinning in Android app | Caddy, expo config |
| Field encryption | AES-256-GCM, 96-bit random nonce, per-user data key wrapped by MASTER_KEY (envelope) | cryptography |
| Search | HMAC-SHA256(name normalised) for matching without decryption | hmac stdlib |
| Passwords | argon2id, run in worker threads (at most 2 at a time per process) so the event loop keeps serving | argon2-cffi, anyio |
| 2FA | TOTP and passkeys | pyotp, webauthn |
| Sessions | 15 min access JWT checked against an active session row, rotating refresh in httpOnly Secure SameSite=Strict cookie (reuse revokes the session), device tokens scoped to ingest. See ADR 004 | pyjwt |
| Rate limiting | Per IP and per device; auth routes 5/min per IP and per api process (2 processes, so up to 10/min). Lockout on the user row after 5 failed password or second-factor attempts: 15 min, doubling per further lockout up to 24 h, reset only by a full sign-in. uvicorn trusts X-Forwarded-For only from the Caddy address | slowapi |
| Input | Pydantic validation, upload size cap 20 MB, auth request bodies 64 KB (Caddy), ingest bodies 1 MB (Caddy and api), file type taken from the first bytes (PDF, ZIP, OLE, text), PDF parsed in memory, XLSX over 100 MB unpacked, PDF streams over 4 MB each or 60 MB together and over 20,000 rows refused. An upload body is read only after the sign-in is checked. A file password lives only in the upload request; loggers that print file content (pdfminer, multipart) are held at warning; the framework is set never to write an upload to disk | pikepdf, msoffcrypto-tool |
| Ingest | The server repeats the phone filter: only bank sender headers on an allowlist (promotional `-P` senders refused), OTP messages dropped; neither is stored or logged. Bank SMS bodies are nulled by the hourly housekeeping at 29 days (limit 30). Device token only, `device_id` must match, 30 requests a minute per device and api process (up to 60 with 2 processes). Bodies encrypted; job arguments are ids only | parsers.sms.filter |
| Disk | Encrypted VPS volume (LUKS) | OS |
| Backups | pg_dump encrypted with age, offsite copy, monthly restore test | age |
| Network | Only 80/443 open; Postgres on internal Docker network; SSH keys only; fail2ban; unattended upgrades | ufw, fail2ban |
| LLM | Masking before any call; fields removed: account numbers, UPI IDs, names, phone, email, PAN | arthashastra.security.masking |
| Audit | Login, failed login, lockout, recovery code use, password reset, passkey and device changes, session revoke, refresh reuse (M1); export, delete, rule change, label change (later). Append only by trigger, which allows only the deletion of rows older than 2 years (retention, migration 0006); IP stored as HMAC. The trigger stops mistakes and casual edits, not a compromised app role: the app connects as the table owner and could drop the trigger. Tamper evidence needs a separate role or off-host copies (phase 3) | audit_log |
| Logs | No PII in logs; structlog processor redacts known fields. Agents log and re-raise the error type only; worker lines are JSON with no tracebacks; database errors hide statement parameters | structlog, SQLAlchemy `hide_parameters` |
| Secrets in code | Pre-commit gitleaks | gitleaks |

## Key management

- Secret files: `secrets/` is mode 0700 (owner only) and the files inside are 0644, because Compose bind-mounts file secrets with host modes and the containers run as non-root uids. On the VPS, restrict who can enter the directory instead of the file modes.

- Keys generated once with `python -m arthashastra.security.keygen --dir secrets` (writes `master_key`, `hmac_key`, `jwt_key`; refuses to overwrite an existing file). In dev `make secrets` does the same and never overwrites. Store master_key and hmac_key in an offline password manager too.
- Envelope: each user has a random 32-byte data key, stored in `users.wrapped_data_key` (AES-256-GCM under MASTER_KEY, user id as associated data) with `users.key_version`. Fields use AES-256-GCM with a 12-byte random nonce prefixed and `table.column` as associated data, so a ciphertext moved to another column or user does not decrypt.
- Search keys: HMAC-SHA256 with HMAC_KEY over the normalised value plus a purpose label (`users.email`, `audit_log.ip`). Rotating HMAC_KEY means recomputing every `_hmac` column, so treat it as permanent.
- JWT_KEY signs access, pending and passkey challenge tokens only. Rotating it signs everyone out and touches no stored data.
- Rotation of MASTER_KEY: `security.crypto.rewrap_data_key` re-wraps per-user data keys with the new key and the row gets the new `key_version`; no bulk re-encryption. The runner command is not built yet (open issue).
- In production (`ENVIRONMENT=prod` or `staging`) the API refuses to start if a key is missing, and OpenAPI docs are off. Compose defaults to `prod`; `docker-compose.dev.yml` sets `dev`.
- Loss of MASTER_KEY = loss of encrypted fields. Document backup of the key.

## Authentication (M1)

- Users are created by `python -m arthashastra.cli create-user` on the server; email and password are prompted, the TOTP QR, setup key and 10 recovery codes are printed once (ADR 003).
- Password sign-in always needs a second factor (TOTP, each step once, or a single-use recovery code). A passkey with user verification signs in alone. Details in ADR 004.
- Unknown email, wrong password and locked account give the same response after the same argon2 work.
- Passkey enrol and device add need a sign-in from the last 5 minutes (a refresh does not count). Lost device: `cli revoke-access` deletes the passkeys and revokes all devices and sessions.
- Accepted for M1: knowing an email is enough to lock password sign-in (denial of service). See ADR 004.
- The learned classifier is a pickle written only by this server and sealed with AES-256-GCM (column `ml_models.blob_enc`): it is opened only after the seal is verified, so a replaced file is refused. The LLM adapter sends only masked merchant text, mode, direction and the number of digits of the amount; a payee that is a person is never sent; the reply must be one key of the fixed list; usage is logged in `llm_usage`. User rules cannot use regular expressions, so a rule cannot make the engine hang.
- Masking before any LLM call: `security.masking.mask_for_llm(text, known_names)` replaces emails, UPI IDs, PAN (also with a space, hyphen, dot or underscore between its parts), account and card numbers (9 or more digits, also split by spaces, hyphens, dots or underscores), phone numbers, bank-masked references (`XX1234`, `card ending 4321`) and the given names. Amounts and dates stay. Property tests prove the values never survive.

## Privacy and DPDP readiness (phase 3)

Purpose-limited consent screen, notice in plain language, export and delete, breach response runbook (72-hour board notification readiness), data retention table (03-DATA-MODEL.md).

## Security tests (part of make security / CI)

bandit, pip-audit, semgrep (p/python, p/owasp-top-ten), gitleaks, OWASP ZAP baseline against staging, unit tests for crypto round-trip, masking, auth flows, and a test that asserts no PII column is stored unencrypted.
