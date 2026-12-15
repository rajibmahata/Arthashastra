# 03 - Data Model (PostgreSQL)

Conventions: UUID v7 primary keys (generated in the app with `uuid-utils`), `created_at`/`updated_at` timestamptz, money as `BIGINT` paise, `enc` = AES-256-GCM ciphertext (`BYTEA`, nonce prefixed), `hmac` = HMAC-SHA256 search key (`BYTEA`). Every table carries `user_id` (multi-user ready from day one; phase 1 has one user), except `instruments`, which is public reference data (ADR 005). Row Level Security on `user_id` from phase 3.

## Ownership (M2)

`user_id` is NULL only on rows shared by everyone: system categories, rules and merchant directory entries. The merchant directory holds system rows only for now (a check). A reference between user rows is a composite foreign key on (`user_id`, id), so the database refuses a link to another user data. Categories can be shared, so references to them are checked by the `require_same_owner` trigger (own or shared only), and their `user_id` cannot change. `rules.conditions` and `rules.action` are JSON: the code that writes user rules must check the ids inside them (M6). Deleting a user cascades to every row except audit_log.

## List filter indexes (M2)

Transactions: (user_id, occurred_at, id) for the list and month; (user_id, flow_type, occurred_at); (user_id, category_id, occurred_at); (user_id, subcategory_id); (user_id, status, occurred_at); (user_id, counterparty_id, occurred_at) for `q`; partial (user_id, amount_paise) where needs_review for the review queue; (user_id, account_id, amount_paise, direction, occurred_at) and (user_id, ref_no_hmac) for dedup. alerts (user_id, status, due_at); recurring_series (user_id, active, next_due_on); rules (user_id, layer, priority). `test_query_plans.py` checks the plans with EXPLAIN on 10,000 rows.

## Core tables

| Table | Key columns | Notes |
| --- | --- | --- |
| users | id, email_enc, email_hmac UNIQUE, password_hash (argon2id), totp_secret_enc, totp_last_step, wrapped_data_key, key_version, failed_logins, lockout_count, locked_until, created_at, updated_at | M1. `wrapped_data_key` is the per-user AES-256 data key wrapped by MASTER_KEY (user id as associated data); `key_version` names the master key that wrapped it. `totp_last_step` blocks reuse of a TOTP code. `failed_logins`, `lockout_count` (migration 0003) and `locked_until` drive the lockout: 5 failures lock for 15 minutes, doubling with each further lockout up to 24 hours; only a full sign-in resets `lockout_count`. Email is stored lower case |
| webauthn_credentials | id, user_id, credential_id UNIQUE, public_key, sign_count, name_enc, created_at, last_used_at | M1. Passkeys. `credential_id` is a random handle from the authenticator (not personal data). A challenge issued before `last_used_at` is refused (no replay) |
| sessions | id, user_id, refresh_hash UNIQUE, prev_refresh_hash, auth_method (password_totp, password_recovery, passkey), created_at, last_used_at, expires_at, revoked_at, revoked_reason (logout, revoked, refresh_reuse, password_reset, access_revoked) | M1. One row per sign-in. Refresh token rotates on each use; only its HMAC is stored. Presenting `prev_refresh_hash` revokes the session. Absolute lifetime 30 days |
| recovery_codes | id, user_id, code_hash, used_at, created_at; UNIQUE(user_id, code_hash) | M1. 10 single-use codes per user, HMAC only |
| devices | id, user_id, name_enc, token_hash UNIQUE, created_at, last_seen_at, revoked_at | M1. Android companion. Device token (HMAC only) is accepted by ingest routes only |
| accounts | id, user_id, kind (bank, card, wallet, loan, demat), institution, last4_enc, last4_hmac, display_name_enc, is_own, created_at, updated_at; UNIQUE(user_id, kind, lower(institution), last4_hmac) NULLS NOT DISTINCT | M2. Registered by the user in setup. last4 is required for bank and card. `institution` is plain text and refuses 5 digits in a row (also split by space, dot, underscore, comma, colon, plus, slash or hyphen) |
| payment_ids | id, user_id, account_id NULL, kind (upi, card, wallet), value_enc, value_hmac; UNIQUE(user_id, kind, value_hmac) | M2. Own UPI IDs, cards and wallets for ownership rules. Value rules in 04-API.md |
| raw_events | id, user_id, source (sms, statement, manual, shortcut, cas, excel), sender, body_enc, body_hmac UNIQUE(user_id, body_hmac), received_at, status (received, parsed, parse_failed, ignored), error | M2. `body_hmac` is HMAC-SHA256 over the 6 character sender header (for SMS), body and received_at (a plain hash of templated SMS could be guessed from a dump). `sender` is the full bank header as received, from the allowlist (M3). body_enc is kept only while the event still has to be parsed or its parse failed (for re-parse after a template fix), never 30 days from `created_at` (when the server stored it, not when the SMS arrived): housekeeping runs hourly and nulls bodies older than 29 days; a partial index on `created_at` serves that purge (migration 0006); a check allows a body only while the status is received or parse_failed. `error` holds an error code only (format checked) |
| uploads | id, user_id, kind (statement, cas, excel), filename_enc, sha256, status (processing, done, failed), parsed_count, error, account_id NULL, period_from, period_to | M2. File bytes never persisted unless opted in; parsed in-process in the API, only results are written (ADR 001). `error` holds a code only |
| counterparties | id, user_id, kind (merchant, person, own, bank, nbfc, amc, rta, broker, insurer, govt), name_enc, name_hmac UNIQUE(user_id, name_hmac), normalized_hmac, display_alias_enc | M2 |
| transactions | id, user_id, account_id, occurred_at, amount_paise (> 0), direction (debit, credit), mode (upi, imps, neft, rtgs, nach, ecs, si, pos, ecom, atm, bill, cheque, internal, other), counterparty_id, ref_no_hmac, balance_after_paise, flow_type, category_id, subcategory_id, confidence NUMERIC(4,3), rule_id, label_source (user, ownership, structural, recurrence, directory, ml, llm), status (parsed, auto, needs_review, confirmed, excluded), recurring_id, notes_enc, codes TEXT[] | M2. A check refuses a flow type or category without `rule_id`, `confidence` and `label_source`. `rule_id` is a stable text key: a system rule key (`sys.cash.atm`), a user rule id or a model version. A manual label needs one too (for example `user.manual`). `codes` (migration 0007) holds only words of `parsers/sms/codes.py` found in the message, because the message text is deleted and the rules of M6 need them. UNIQUE(user_id, account_id, direction, amount_paise, ref_no_hmac) where account and reference are set |
| transaction_sources | id, user_id, transaction_id, raw_event_id; UNIQUE(transaction_id, raw_event_id) | M2. Links merged duplicates; rows go with their transaction or raw event |
| categories | id, user_id NULL for system, parent_id, level (1,2,3), key (system only, UNIQUE), name, flow_type, is_system, sort, active, seed_version | M2. Seeded taxonomy. Level 1 is system only. `name` holds category, merchant or instrument names, never a person |
| rules | id, user_id NULL for system, key (system only, UNIQUE), priority, layer, conditions JSONB, action JSONB, created_by (system, user), active, hits, seed_version | M2. See 06-CLASSIFICATION-RULES.md. User rules match by HMAC and ids, never free text names |
| merchant_directory | id, user_id NULL for system, key (system only, UNIQUE), pattern, normalized_name, category_id NULL for bank, nbfc and other kind-only rows such as AMAZON PAY, kind (as counterparties), active, seed_version | M2. Seed data, versioned. System rows only for now: CHECK (user_id IS NULL) |
| recurring_series | id, user_id, counterparty_id, kind (emi, sip, subscription, rent, bill, insurance, salary, other), interval (weekly, monthly, quarterly, yearly), amount_typical_paise, amount_tolerance_pct, day_of_period, next_due_on, last_seen_on, active | M2 |
| loans | id, user_id, account_id, lender, principal_paise, emi_paise, start_on, end_on, source (excel, manual) | M2. `lender` is an institution name and refuses 5 digits in a row |
| instruments | id, isin UNIQUE, amfi_code UNIQUE when set, name, kind (mf, equity, etf, bond) | M2. Public reference data with no owner |
| holdings | id, user_id, instrument_id, folio_enc, folio_hmac, units NUMERIC(18,4), value_paise, nav NUMERIC(18,4), as_of, source (cams, kfin, nsdl, cdsl); UNIQUE(user_id, instrument_id, folio_hmac, as_of, source) | M2. `nav` is a unit price in rupees, not a money amount |
| investment_txns | id, user_id, instrument_id, date, kind (purchase, sip, redemption, switch, dividend), direction (debit, credit), units, amount_paise (> 0), matched_transaction_id, folio_hmac; UNIQUE(user_id, instrument_id, folio_hmac, date, kind, direction, units, amount_paise) NULLS NOT DISTINCT | M2. SIP confirmation link. `direction` separates the two legs of a switch. The unique key stops a second import adding rows |
| other_assets | id, user_id, kind (fd, rd, ppf, epf, nps, gold, insurance, other), name_enc, value_paise, maturity_on, premium_due_on, source (excel, manual) | M2 |
| alerts | id, user_id, kind, ref_table, ref_id, due_at, payload JSONB, status (pending, sent, dismissed, snoozed), sent_at; UNIQUE(user_id, kind, ref_table, ref_id, due_at) | M2. `payload` holds ids, numbers, dates and agent names only. The unique key keeps agents idempotent. M3 kinds: `job_failed` (`ref_table` = agent name, `ref_id` = entity id or NULL, payload `agent`, `job_id`, `entity_id`) and `queue_stale` (`ref_table` = `queue_monitor`, payload `depth`, `oldest_pending_age_s`); `due_at` is midnight IST of the day, so there is at most one per subject and day |
| push_subscriptions | id, user_id, endpoint_enc, endpoint_hmac UNIQUE(user_id, endpoint_hmac), p256dh_enc, auth_enc, created_at | M2. Endpoint URLs are case sensitive: build `endpoint_hmac` with `keys.token_hash`, not `search_key` |
| chat_messages | id, user_id, session_id, role (system, user, assistant, tool), content_enc, tool_calls_enc, created_at | M2 |
| ml_models | id, user_id, version (UNIQUE with user), blob_enc (the trained classifier, AES-256-GCM with the data key of the user, base64 inside), labels, accuracy NUMERIC(4,3), created_at | M6 (migration 0009). Written by the weekly retrain; the newest version is used |
| llm_usage | id, user_id, purpose (classify, chat, report), input_tokens, output_tokens, cost_micro_usd, created_at | M2. Enforces monthly cap |
| audit_log | id, user_id, actor (user, cli, system), action, entity, entity_id, detail JSONB, ip_hmac, created_at | M1. Append only: a trigger refuses UPDATE, TRUNCATE and the DELETE of any row younger than 2 years (migration 0006). No foreign key on user_id so entries outlive a deleted user. `detail` passes the log redaction list; IP stored as HMAC only. Index (user_id, created_at) |
| settings | id, user_id, key, value JSONB; UNIQUE(user_id, key) | M2. Thresholds, alert times, excel mapping. `value` holds ids, amounts and dates only |

## Seed data

Files in `services/arthashastra/db/seed/*.yaml`, applied by `python -m arthashastra.db.migrate` after Alembic (the api container runs it before uvicorn starts).

- `categories`: 7 flow types and 47 level-2 categories (see 06-CLASSIFICATION-RULES.md).
- `merchant_directory`: 307 patterns for common Indian merchants, banks, NBFCs, AMCs, RTAs, brokers, insurers and government payees.
- `rules`: 20 system rules (3 ownership, 17 structural).

Each row has a permanent `key`; its id is a UUID v7 derived from the key (fixed timestamp, hash of table and key), so it is the same in every database. A re-run writes nothing. An entry removed from a file is deactivated (`active = false`), never deleted. Only rows with `user_id` NULL are touched. Each file has a `version`, stored in `seed_version`. The load runs in one transaction under an advisory lock.

## Retention

| Data | Kept |
| --- | --- |
| raw_events.body_enc | Only until parsed (or while the parse fails); nulled on success, or by the hourly housekeeping once stored more than 29 days (limit 30 days) |
| Upload files | Not stored (in-memory parse) |
| Transactions, holdings | Until user deletes |
| audit_log | 2 years. Housekeeping deletes older rows; the trigger allows exactly that (migration 0006) |
| sessions | Deleted by housekeeping 30 days after they were revoked or expired |
| Finished jobs (Procrastinate) | 7 days, failed ones included (their alert stays) |

## Column classification (ACS.1)

Every text, bytea and JSON column is listed in `services/tests/integration/test_pii_columns.py` as `enc`, `hmac`, `hash` or `safe` (with a reason). A new column that is not listed fails the test. Suffixes: `_enc` AES-256-GCM with associated data `table.column`, `_hmac` HMAC-SHA256 search key, `_hash` one-way hash. Migrations 0002 and 0003 (M1) create the auth tables above; migrations 0004 and 0005 (M2) add the rest (ADR 002, ADR 005); migration 0006 (M3) changes the audit trigger and the body purge index.
