# 03 - Data Model

Two databases with very different jobs. Money is integer paise everywhere.

## A. Device database (the real data) - `packages/core/db`

SQLite on Android (SQLCipher) and in-memory SQLite in the PWA, same schema and migrations. Every row has `id` (UUID v7), `hlc` (hybrid logical clock string) and `deleted` (tombstone flag) for sync.

| Table | Key columns |
| --- | --- |
| accounts | kind (bank, card, wallet, loan, demat), institution, last4, display_name, is_own |
| payment_ids | account_id, kind (upi, vpa, card), value |
| transactions | account_id, occurred_at, amount_paise, direction, mode, counterparty_id, ref_no, balance_after_paise, flow_type, category_id, subcategory_id, confidence, rule_id, label_source (user, ownership, structural, recurrence, directory, ml, llm), status (auto, needs_review, confirmed, excluded), codes (JSON list of short codes), recurring_id, source (sms, statement, manual, shortcut), source_hash, notes |
| transaction_sources | transaction_id, source, source_hash |
| counterparties | kind (merchant, person, own, bank, broker, insurer, govt), name, normalized, alias |
| categories | parent_id, level, name, flow_type, is_system |
| rules | priority, layer, conditions JSON, action JSON, created_by, active |
| ml_models | version, weights JSON, trained_at, eval_accuracy |
| recurring_series | counterparty_id, kind, interval, amount_typical_paise, tolerance_pct, day_of_period, next_due_on, last_seen_on, active |
| loans | account_id, lender, principal_paise, emi_paise, start_on, end_on |
| instruments | isin, amfi_code, name, kind |
| holdings | instrument_id, folio, units, value_paise, nav, as_of, source |
| investment_txns | instrument_id, date, kind, units, amount_paise, matched_transaction_id |
| other_assets | kind (fd, rd, ppf, epf, nps, gold, insurance, other), name, value_paise, maturity_on, premium_due_on |
| alerts | kind, ref_table, ref_id, due_at, payload JSON, status, notified_at |
| chat_messages | session_id, role, content, tool_calls JSON |
| settings | key, value JSON (thresholds, alert times, excel mapping, recovery mode). `bill:<card or emi>\|<bank>\|<last 4>` holds the latest bill a bank wrote about: amount, least to pay, due date, last 4 digits and the day it was told, never the message. `repeat:<payee id>` holds your answer to "Does this come again?". `regular:<payee id>` holds your plan for a regular shop, or that its alerts are off. `recurring:<series id>` holds what you changed on a repeating payment (name, kind, purpose, amount, interval, day, stopped, added by you, paid on, and every day you said it was paid with its amount). `recurring:shop:<payee id>` says that you follow or stopped a regular shop |
| local_audit | action, entity, entity_id, detail JSON, at |
| sync_state | last_pulled_seq, pending_count, last_snapshot_seq |

Device-only, never synced: `sync_outbox` (queued ciphertext), `sms_log` (source_hash, status failed or ignored, reason, and for failed messages only the sender, body and received time, kept for retry and purged after 90 days; ignored rows hold no text), `sms_source` (source_hash, sender, body with long account or card numbers masked to the last 4 digits, received time: the bank message behind a recorded transaction, shown on the transaction details so the owner can check where a payment came from; kept as long as the device database), `device_flags` (one-off markers of this device), Android secure-store DK entry.

Seed data shipped with the app and refreshed from `GET /reference/*`: categories, merchant directory, system rules, bank short codes.

## B. Server database (no readable financial data) - PostgreSQL

| Table | Columns | Notes |
| --- | --- | --- |
| users | id, email_enc, email_hmac UNIQUE, created_at, role (user, admin), status | Email encrypted with SERVER_SECRET (needed to send codes) |
| credentials | user_id, kdf_salt, kdf_params JSON, auth_hash (argon2id of auth_key), totp_secret_enc, recovery_mode (admin, code), updated_at | |
| wrapped_keys | user_id, kind (password, admin, code, passkey:<cred_id>), blob BYTEA, version, created_at | Opaque to server |
| webauthn_credentials | user_id, credential_id, public_key, sign_count | Login passkeys |
| devices | id, user_id, name, platform, last_seen_at, revoked | |
| sync_records | user_id, seq BIGSERIAL, device_id, ciphertext BYTEA, size, created_at | Unreadable |
| sync_snapshots | user_id, upto_seq, ciphertext BYTEA, created_at | Latest 2 kept |
| inbox_keys | user_id PK, public_key BYTEA (32), updated_at | Public half of the inbox key pair; the private half exists only on devices (M13) |
| inbox_items | id, user_id, dedupe_hash BYTEA (HMAC of the message hash), ciphertext BYTEA, created_at | Sealed to the inbox public key, unreadable; deleted on ack or after 14 days (M13) |
| recovery_requests | id, user_id, status (pending, approved, done, rejected, expired), email_verified_at, approved_by, done_at | |
| email_codes | user_id, purpose, code_hash, expires_at, attempts | |
| llm_usage | user_id, input_tokens, output_tokens, cost_micro_usd, created_at | No prompt content |
| audit_log | actor, action, target_user_id, detail JSON, ip_hmac, created_at | Append only |
| reference_versions | name (categories, merchants, rules, codes), version, payload JSON | Public reference data |

A schema test fails if any server table gains a column for amounts, merchants, transactions or holdings.

## Retention

| Data | Kept |
| --- | --- |
| Request bodies to /process/* | Never stored, never logged |
| sync_records | Until superseded by a snapshot |
| Account and keys | Until account deletion (DELETE /me removes everything) |
| audit_log | 2 years |

## Device migration 4 (CR-025)

`transactions.paired_with` (text, synced): the id of the other leg of a move between two own accounts, or `-` when the owner said it is not an own move. Own moves never count in spending or income (V4). Two kinds of helper rows have fixed ids: `mirror:<id>` (`source` `mirror`) is the side of a move on the account you or the bank message named (CR-092), until the bank reports it and the real record takes its place; `fee:<id>` (`source` `move_fee`, no account) is the fee inside a transfer. `recurring_series` ids: `rec:<first payment id>` for one found from payments, `card-bill:<account id>`, `loan-emi:<loan id>`, `premium:<asset id>`, so every device makes the same row. `recurring_series.kind`: emi, subscription, bill, person, sip, card, income; `interval`: weekly, monthly, quarterly, halfyearly, yearly.

Not a payment (CR-083): `status = 'excluded'` with `duplicate_of` null. Settings rows with a fixed id hold two choices of the owner: `payment.real:<id>` (it is a payment, do not mark it again) and `payee:<id>` (the payee was typed, reading the message again keeps it). A payee renamed for all payments is `counterparties.alias`.

`transactions.duplicate_of` (text, synced, device schema v7): the id of the record this one is a copy of, or null. A duplicate keeps `status = 'excluded'`, so spending, income and investment totals count the payment once, and it stays linked to its message so reading messages again does not recreate it. Set automatically only for identical twin messages (same sender, same text, within 10 minutes, same account and amount) and by hand from the payment details; "Not a duplicate" clears it. A copy of a copy points at the original.

## Device migration 5 (CR-025 step 2)

`accounts.source` (text, `sms` when the app added it) and `accounts.needs_review` (0 or 1, 1 until the owner keeps it). New synced table `ignored_accounts` (`institution`, `last4`, `kind`): an account the owner deleted, so a later message does not add it again. Only a bank name and 4 digits, never a full number.

## Month a payment counts in (CR-080)

A row in `settings` (synced) with `id` and `key` `month:<transaction id>` and as `value` the first instant (UTC) of the month the payment counts in. No row: it counts when it happened. `occurred_at` is never changed. Every monthly total reads it through `IN_RANGE` in `views/flow.ts`. The row `month_end.asked` holds the month and the payment ids that the month-end card already asked about.
