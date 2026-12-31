# 12 - Local-first Storage, Keys, Sync and Recovery

This is the core design decision of Arthashastra. Read it before 02, 03, 05 and 07.

## 1. The rule

Financial data lives only on the user devices. The server never stores readable financial data. The server does three things:

1. **Processes** (stateless): parses SMS, statements, CAS and Excel, classifies, trains the ML model, proxies the optional LLM. It keeps nothing after the response.
2. **Holds locked copies** (sync): stores encrypted change records it cannot decrypt, so phone and laptop stay in sync and data survives a lost phone.
3. **Manages accounts**: login, devices, password change, admin-approved recovery.

## 2. Worked example (one transaction)

1. Bank SMS arrives on the Android app: "Rs 420 debited from A/c XX1234 to SWIGGY via UPI".
2. App filters it (bank sender, not OTP) and reads it on the phone. `/process/sms` stays for the iPhone Shortcut path and for older app builds, and is no longer called by the app.
3. The phone gets the fields from its own reader, then calls the API to classify in memory. The API returns `{amount_paise: 42000, direction: debit, mode: upi, counterparty: "Swiggy", flow: spending, category: "Food and dining", confidence: 0.9, rule_id: ...}` and discards the input.
4. App runs device agents (dedup, validate balance, recurring check) and saves the transaction in its encrypted local database.
5. App writes a change record `{op: upsert, table: transactions, id, row, hlc}`, encrypts it with the Data Key and calls `POST /sync/push`. Server stores ciphertext + sequence number.
6. Laptop PWA calls `GET /sync/pull?since=<seq>`, decrypts with the Data Key, applies the change to its local database, shows "Swiggy -₹420".

The server never saw the SMS text. It saw the payee name for the length of the classify request (to be removed in step 4), and ciphertext afterwards.

## 3. Keys

| Key | What it is | Where it lives |
| --- | --- | --- |
| Data Key (DK) | Random 256-bit key that encrypts all data and sync records | Only on devices (in memory after unlock; Android Keystore if biometric unlock is enabled) |
| Password keys | Argon2id(password, salt) -> 64 bytes, split into `auth_key` (first 32) and `wrap_key` (last 32) | Derived on device each login; never stored |
| auth_key | Proves the password to the server | Sent at login; server stores only argon2id(auth_key) |
| wrap_key | Locks DK -> `dk_by_password` (XChaCha20-Poly1305) | Never leaves device |
| Admin recovery key pair | X25519 key pair; DK is sealed to the public key -> `dk_by_admin` | Public key built into the app; **private key offline only** (admin laptop / printed), never on the server |
| Personal recovery code (optional mode) | 24-word code; locks DK -> `dk_by_code` | Written down by the user; used instead of admin recovery in "Only I can recover" mode |

Library: libsodium everywhere (`react-native-libsodium` on Android, `libsodium-wrappers-sumo` on web, `PyNaCl` + `argon2-cffi` on Python). Argon2id parameters: opslimit MODERATE, memlimit 64 MB (tune per device; store params with the salt).

### Sign up
1. Device generates DK, salt.
2. Derives auth_key and wrap_key from the password.
3. Creates `dk_by_password` and `dk_by_admin` (or `dk_by_code` if user chose "Only I can recover").
4. Sends email, salt, KDF params, argon2id-ready auth_key, both wrapped keys. Server stores them; it cannot open either.

### Login on a new device
1. `POST /auth/prelogin {email}` returns salt and KDF params.
2. Device derives keys, `POST /auth/login {email, auth_key}` (+ TOTP) returns session + `dk_by_password`.
3. Device unwraps DK with wrap_key, pulls the latest snapshot and changes.

### Change password (Kolkata@2026 -> Howrah@2027)
Device unwraps DK with the old wrap_key, derives new keys, re-wraps DK, sends new salt, new auth_key and new `dk_by_password`. Data is not re-encrypted. Other devices stay signed in (they hold DK) but must use the new password next time.

### Forgot password (admin recovery)
1. User taps Forgot password, verifies email with a 6-digit code (own SMTP).
2. A recovery request appears in the admin panel (`/admin/recovery`), status pending.
3. Admin verifies identity out of band, approves, downloads that user `dk_by_admin` blob.
4. Admin runs the offline tool on the admin laptop: `arthashastra-recover --key admin_private.key --blob dk_by_admin.bin --temp-password <generated>`. The tool unseals DK, derives new keys from the temporary password, outputs a new `dk_by_password`, salt and auth_key hash input.
5. Admin uploads the output; server replaces the password material, marks the request done, emails the user, writes audit log.
6. User signs in with the temporary password and is forced to set a new one (normal password change).

The admin private key never touches the server. In "Only I can recover" mode there is no `dk_by_admin`; the user types the 24-word code on a device to re-wrap DK.

### Biometric / passkey unlock
- Android: after first password login, DK is stored with `expo-secure-store` (Keystore, `requireAuthentication: true`), unlocked by fingerprint or face.
- Web PWA: WebAuthn passkey for login; if the browser supports the WebAuthn PRF extension, PRF output wraps DK (`dk_by_passkey`) for password-free unlock on that device; otherwise password each session (or remembered device for 30 days using a non-extractable WebCrypto key in IndexedDB).
- A new device always needs the password once.
- The Android app offers the fingerprint once there are payments, or after three opens. "Not now" is respected for five opens, and after three refusals it stops asking (CR-078, decision 021).

### A code every 30 days
- A sign in on the server ends 30 days after its last authenticator code. Using the app does not extend it.
- At the next unlock with a connection, by password or fingerprint, the app stays locked and asks for the password and a code. The same happens when the sign in was ended from another device. Nothing on the device is removed and the fingerprint stays on.
- Without a connection the data on the device still opens, and nothing syncs until the code is given. This check protects the account and the sync; the data at rest is protected by the Data Key.

## 4. Device storage

| Device | Store | Encryption at rest |
| --- | --- | --- |
| Android app (primary) | SQLite via `expo-sqlite` | SQLCipher, key derived from DK |
| PWA | Encrypted sync records cached in IndexedDB; on unlock, decrypted into an in-memory SQLite (`sql.js` / wa-sqlite) for queries | Ciphertext at rest; plaintext only in memory while unlocked |

The same schema (docs/03-DATA-MODEL.md, device section) is used on both, via `packages/core`.

## 5. Sync protocol

- **Change record:** `{id, table, row_id, op: upsert|delete, row, hlc, device_id}` encrypted with DK (XChaCha20-Poly1305, AD = user_id + device_id + seq_hint).
- **Push:** `POST /sync/push {records:[ciphertext...], idempotency_key}` -> server assigns increasing `seq` per user.
- **Pull:** `GET /sync/pull?since=seq&limit=500`.
- **Conflict rule:** last writer wins per row using Hybrid Logical Clock (HLC) timestamps; deletes are tombstones; user labels (category changes) beat automatic labels regardless of time, except a label you took back yourself, which goes first as a user label without a category (decision 022).
- **Snapshots:** each month, or after 5,000 records, a device uploads an encrypted full snapshot; server deletes records older than the snapshot. New devices download snapshot + later records.
- **Offline:** devices queue changes and push when online.
- **Server view:** user_id, seq, size, timestamps. No content.

## 5b. Inbox for the iPhone Shortcut (M13)
An iPhone cannot read SMS, so a Shortcut posts each bank message to `/shortcut/sms` with a device token. The server parses it in memory (same code as `/process/sms`), seals the result with `crypto_box_seal` to the user inbox public key and keeps only that ciphertext. The key pair is derived from the Data Key (`subKey(dk, "inbox")`), so every device has it and the server only ever gets the public half. A device pulls `/inbox` on open, opens each item, records it with `source = shortcut` and the same `source_hash` as the Android path (one SMS, one hash, so it can never count twice), then acknowledges it. Items expire after 14 days. The server briefly sees the SMS text while it answers (the same as `/process/sms`) and never stores or logs it.

## 6. What runs where

| Work | Where | Why |
| --- | --- | --- |
| SMS capture and filter | Android app | Only the phone can read SMS |
| Parse SMS | Device (`packages/core/src/sms`, a port of the Python reader, checked against it by `fixtures/sms-parse-parity.json`) | The message text never leaves the phone (decision 011) |
| Parse statements, CAS, Excel | Server, stateless (Python) | Python libraries; nothing stored |
| Classification (rules, directory, user rules sent with request) | Server, stateless | One engine, Python |
| ML training | Server, stateless: device sends labelled examples, gets model weights (JSON) back | scikit-learn |
| ML inference | Device (TypeScript dot product over TF-IDF weights) | Works offline, no data sent |
| Dedup, validation, recurring detection, portfolio math, insights, chat SQL tools | Device agents (`packages/core`, TypeScript) | Need full history, which only the device has |
| Reminders | Android: local notifications from a background task (WorkManager via `expo-background-task`). PWA: shown when opened | Server has no data to schedule from |
| LLM (optional) | Server proxies a masked prompt built on device | API key stays on server |

## 7. Trade-offs accepted

- Lost password + lost admin key (or lost recovery code) = data unrecoverable. Keep the admin key in two offline places.
- Admin recovery means the admin can technically read data of users in admin-recovery mode. Users are told this at signup and can choose "Only I can recover".
- PWA alerts appear only when the PWA is opened; the Android app delivers alerts on time.
- The server briefly processes SMS and PDFs in memory. Processing endpoints must not log bodies or write to disk (tested).
