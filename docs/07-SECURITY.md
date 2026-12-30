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
| Code every 30 days | A sign in ends 30 days after its last authenticator code, however often it is used; unlocking then needs the password and a code. Without a connection the local data still opens | Server sessions, client unlock |
| Biometric unlock | DK in Android Keystore behind fingerprint/face; WebAuthn PRF on web where supported | expo-secure-store, WebAuthn |
| 2FA | TOTP + passkeys for login. Optional fixed code for one made up Play review account, never an admin, off by default (decision 013) | pyotp, webauthn |
| Recovery | Admin-sealed DK (crypto_box_seal), offline unseal tool, email verification, admin approval, audit, user notified | PyNaCl |
| Recovery choice | "Only I can recover" mode with 24-word code, no admin blob | libsodium |
| Server statelessness | /process/* never writes DB/disk, no body logging; temp files forbidden (in-memory BytesIO) | tests + middleware |
| LLM | Masked on device, re-checked on server, token cap, off by default | packages/core/chat, arthashastra.security.masking |
| Transport | TLS 1.2+, HSTS, HTTPS only in the Android app; certificate pinning is optional (`ARTHA_PIN_SHA256` at build time) | Caddy |
| Rate limiting | Per IP and device; wrong passwords lock the account, also inside a session (password change, account delete) | slowapi |
| Limits per account | Sync storage (`SYNC_QUOTA_MB`, 256), 50 devices, 20 wrapped keys | api |
| Left alone | Locks after 5 minutes in the background (Android) or 15 idle minutes (web) | apps/client/lib/auto-lock.tsx |
| Setup left in the middle | Authenticator key and backup codes stay in the Keystore backed store (web: the tab) until the setup ends, at most 7 days. No password, no DK (decision 019) | apps/client/lib/unfinished-setup.ts |
| On the screen | Android: screenshots and the app switcher preview are blocked; alerts hide their text on a locked phone | plugins/screen-privacy.cjs, notifier.ts |
| Password hashing cost | The app refuses a server that asks for less than its own setting | packages/core/src/auth |
| Admin role | Signup makes only the first admin; others with `cli make-admin` on the server | arthashastra.cli |
| Network | Only 80/443 public; Postgres internal; SSH keys only; fail2ban; unattended upgrades | ufw, fail2ban |
| Backups | Server dump (already ciphertext) encrypted again with age; device export file encrypted with DK | age |
| Audit | Logins, key changes, recovery steps, admin actions; device-local audit for label changes | audit_log, local_audit |

## Admin recovery safeguards

1. Private key generated offline (`arthashastra-recover keygen`), stored on the admin laptop (encrypted file) and as a printed QR backup in a safe place.
2. Recovery requires: email code verified by the user + admin approval in the panel + offline tool run. Each step audited.
3. The user receives an email when recovery is approved and when it is completed.
4. Users choosing "Only I can recover" have no admin blob; the signup screen explains both choices.
5. Admin key rotation: the new public key ships in the web build and the next app build; a device re-seals DK to it at the next full sign in (password and code), not at an unlock. Keep the old private key until everyone has signed in again. Steps: docs/runbooks/recovery-drill.md.

## Privacy and DPDP readiness (phase 3)

Plain-language notice at signup covering: data stays on your devices, what the server sees (account email, ciphertext, transient processing), the admin recovery option and its meaning, export and delete. Breach runbook still required for account data.

## Security tests (CI)

bandit, pip-audit, semgrep, gitleaks, OWASP ZAP baseline; crypto test vectors shared by Python and TypeScript (same inputs give same outputs); tests that /process/* leaves no rows, files or log lines containing input; schema test that the server has no financial columns; recovery flow end to end with a test admin key; password change keeps data readable on all devices.


## Scam and phishing messages

A message from a listed bank sender can still be a scam (a spoofed header, or a look alike alert with a link). It must never become a transaction.

- Layer 1, sender list: only bank headers are read (`sms-headers.ts`, `senders.py`).
- Layer 2, one time codes are dropped.
- Layer 3, scam screen (`isScam` on the phone, `is_scam` on the server, same cases in `fixtures/sms-scam-cases.json`): a link with threat or lure words, a remote access app or an APK, a request for a card number, CVV, PIN or password, or a debit or credit alert that carries a shortener, odd domain or IP address link. A real alert (amount, debit or credit verb, account or reference mask) is only dropped for the strongest of these, so real alerts pass.
- Layer 4, the server refuses the same messages in `/process/sms` and the Shortcut inbox, so an old or faulty app cannot get one recorded.
- A screened message is counted (`scam`), never stored in the sms log, never sent. The owner sees only the count.
- Limit: these are signals, not a guarantee. A scam with no link, no threat words and no request cannot be told from a plain message by its text. A transaction that does get through still passes the parser (an amount, direction and account or reference are required) and the validate agent.

## Background check and the text receiver

- The receiver is protected by `BROADCAST_SMS`, so only Android can start it. It reads the sender only, never the text, and stores nothing.
- It does nothing unless the owner turned on background checks (a Keystore copy of the Data Key, this device only, available when unlocked). Turning it off removes the copy.
- The background job uses the network only when a bank message (not a code, not a scam) was found: one parse call and one sync, with a session token asked for only then. A failed run loses nothing; everything is idempotent.
