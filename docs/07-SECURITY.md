# 07 - Security and Privacy (local-first)

Goal: the server cannot read any financial data, even if fully stolen. Key design: docs/12-LOCAL-FIRST-KEYS-AND-SYNC.md.

## Data classification

| Class | Examples | Where | Protection |
| --- | --- | --- | --- |
| Financial data | Transactions, balances, holdings, categories, rules, chat | Devices only; server holds ciphertext | Data Key (DK) on device; SQLCipher on Android; ciphertext at rest in PWA |
| Keys | DK, wrap_key, auth_key | Devices (memory / Android Keystore) | Never sent in clear; DK only as wrapped blobs |
| Admin recovery private key | X25519 private key | Offline admin laptop + printed backup | Never on the server or in git |
| Account data | Email, TOTP secret | Server | Encrypted with SERVER_SECRET; email HMAC for lookup |
| Transient processing input | SMS text, statement and CAS PDFs, PDF passwords | Server memory during one request | No disk, no logs, no DB |
| Never stored anywhere | PDF passwords, full account numbers, OTP SMS, personal SMS | - | Dropped |

## Controls

| Layer | Control | Library / tool |
| --- | --- | --- |
| Password handling | Argon2id on device, split into auth_key and wrap_key; server stores argon2id(auth_key) | libsodium, argon2-cffi |
| Data encryption | XChaCha20-Poly1305 with DK for sync records and snapshots | libsodium |
| Device storage | SQLCipher (Android); PWA keeps ciphertext in IndexedDB, plaintext only in memory | expo-sqlite (SQLCipher), sql.js |
| Biometric unlock | DK in Android Keystore behind fingerprint/face; WebAuthn PRF on web where supported | expo-secure-store, WebAuthn |
| 2FA | TOTP + passkeys for login | pyotp, webauthn |
| Recovery | Admin-sealed DK (crypto_box_seal), offline unseal tool, email verification, admin approval, audit, user notified | PyNaCl |
| Recovery choice | "Only I can recover" mode with 24-word code, no admin blob | libsodium |
| Server statelessness | /process/* never writes DB/disk, no body logging; temp files forbidden (in-memory BytesIO) | tests + middleware |
| LLM | Masked on device, re-checked on server, token cap, off by default | packages/core/chat, arthashastra.security.masking |
| Transport | TLS 1.2+, HSTS, certificate pinning in Android app | Caddy |
| Rate limiting | Per IP, email and device | slowapi |
| Network | Only 80/443 public; Postgres internal; SSH keys only; fail2ban; unattended upgrades | ufw, fail2ban |
| Backups | Server dump (already ciphertext) encrypted again with age; device export file encrypted with DK | age |
| Audit | Logins, key changes, recovery steps, admin actions; device-local audit for label changes | audit_log, local_audit |

## Admin recovery safeguards

1. Private key generated offline (`arthashastra-recover keygen`), stored on the admin laptop (encrypted file) and as a printed QR backup in a safe place.
2. Recovery requires: email code verified by the user + admin approval in the panel + offline tool run. Each step audited.
3. The user receives an email when recovery is approved and when it is completed.
4. Users choosing "Only I can recover" have no admin blob; the signup screen explains both choices.
5. Admin key rotation: new public key ships in an app update; devices re-seal DK to the new key on next unlock.

## Privacy and DPDP readiness (phase 3)

Plain-language notice at signup covering: data stays on your devices, what the server sees (account email, ciphertext, transient processing), the admin recovery option and its meaning, export and delete. Breach runbook still required for account data.

## Security tests (CI)

bandit, pip-audit, semgrep, gitleaks, OWASP ZAP baseline; crypto test vectors shared by Python and TypeScript (same inputs give same outputs); tests that /process/* leaves no rows, files or log lines containing input; schema test that the server has no financial columns; recovery flow end to end with a test admin key; password change keeps data readable on all devices.
