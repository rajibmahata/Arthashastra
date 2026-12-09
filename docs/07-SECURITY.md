# 07 - Security and Privacy

Goal: a stolen server, database dump or backup reveals nothing useful. No system is unhackable; limit the blast radius at every layer.

## Data classification

| Class | Examples | Handling |
| --- | --- | --- |
| Secret | MASTER_KEY, HMAC_KEY, VAPID private key, OpenAI key | Docker secrets, never in git or logs |
| Sensitive PII | PAN, account and card last 4, UPI IDs, payee names, email, phone, folio numbers | AES-256-GCM field encryption + HMAC for lookup |
| Financial | Amounts, dates, categories, balances | Plain columns inside encrypted disk; access only via API |
| Never stored | PDF passwords, full account numbers, personal SMS, OTP SMS | Rejected or dropped |

## Controls

| Layer | Control | Library / tool |
| --- | --- | --- |
| Phone | Sender allowlist (bank DLT headers like XX-HDFCBK), OTP regex drop, personal SMS never read beyond filter | Android companion code |
| Transport | TLS 1.2+, HSTS, certificate pinning in Android app | Caddy, expo config |
| Field encryption | AES-256-GCM, 96-bit random nonce, per-user data key wrapped by MASTER_KEY (envelope) | cryptography |
| Search | HMAC-SHA256(name normalised) for matching without decryption | hmac stdlib |
| Passwords | argon2id | argon2-cffi |
| 2FA | TOTP and passkeys | pyotp, webauthn |
| Sessions | 15 min access JWT, rotating refresh in httpOnly cookie, device tokens scoped to ingest | pyjwt |
| Rate limiting | Per IP and per device | slowapi |
| Input | Pydantic validation, upload size cap 20 MB, MIME sniff, PDF parsed in memory, zip bomb guard | python-magic |
| Disk | Encrypted VPS volume (LUKS) | OS |
| Backups | pg_dump encrypted with age, offsite copy, monthly restore test | age |
| Network | Only 80/443 open; Postgres on internal Docker network; SSH keys only; fail2ban; unattended upgrades | ufw, fail2ban |
| LLM | Masking before any call; fields removed: account numbers, UPI IDs, names, phone, email, PAN | arthashastra.security.masking |
| Audit | Login, export, delete, rule change, label change | audit_log |
| Logs | No PII in logs; structlog processor redacts known fields | structlog |
| Secrets in code | Pre-commit gitleaks | gitleaks |

## Key management

- Secret files: `secrets/` is mode 0700 (owner only) and the files inside are 0644, because Compose bind-mounts file secrets with host modes and the containers run as non-root uids. On the VPS, restrict who can enter the directory instead of the file modes.

- MASTER_KEY generated once (`python -m arthashastra.security.keygen`), stored as Docker secret and in an offline password manager.
- Rotation: new master key re-wraps per-user data keys; no bulk re-encryption needed.
- Loss of MASTER_KEY = loss of encrypted fields. Document backup of the key.

## Privacy and DPDP readiness (phase 3)

Purpose-limited consent screen, notice in plain language, export and delete, breach response runbook (72-hour board notification readiness), data retention table (03-DATA-MODEL.md).

## Security tests (part of make security / CI)

bandit, pip-audit, semgrep (p/python, p/owasp-top-ten), gitleaks, OWASP ZAP baseline against staging, unit tests for crypto round-trip, masking, auth flows, and a test that asserts no PII column is stored unencrypted.
