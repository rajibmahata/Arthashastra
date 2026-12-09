# 03 - Data Model (PostgreSQL)

Conventions: UUID v7 primary keys, `created_at`/`updated_at` timestamptz, money as `BIGINT` paise, `enc` = AES-256-GCM ciphertext (`BYTEA`, nonce prefixed), `hmac` = HMAC-SHA256 search key (`BYTEA`). Every table carries `user_id` (multi-user ready from day one; phase 1 has one user). Row Level Security on `user_id` from phase 3.

## Core tables

| Table | Key columns | Notes |
| --- | --- | --- |
| users | id, email_enc, email_hmac, password_hash (argon2id), totp_secret_enc, created_at | |
| webauthn_credentials | id, user_id, credential_id, public_key, sign_count | Passkeys |
| accounts | id, user_id, kind (bank, card, wallet, loan, demat), institution, last4_enc, last4_hmac, display_name, is_own | Registered by user in setup |
| payment_ids | id, user_id, account_id, kind (upi, vpa, card), value_enc, value_hmac | Own UPI IDs for self-transfer detection |
| raw_events | id, user_id, source (sms, statement, manual, shortcut, cas, excel), sender, body_enc, body_sha256 UNIQUE(user_id, body_sha256), received_at, status, error | body_enc is kept only while parsing fails (for re-parse after a template fix), max 30 days; parsed events keep only the hash |
| uploads | id, user_id, kind (statement, cas, excel), filename_enc, sha256, status, parsed_count, error | File bytes never persisted unless opted in; parsed in-process in the API, only results are written (ADR 001) |
| counterparties | id, user_id, kind (merchant, person, own, bank, broker, insurer, govt), name_enc, name_hmac, normalized_hmac, display_alias | |
| transactions | id, user_id, account_id, occurred_at, amount_paise, direction (debit, credit), mode (upi, imps, neft, rtgs, nach, ecs, si, pos, ecom, atm, bill, cheque, internal, other), counterparty_id, ref_no_hmac, balance_after_paise, flow_type, category_id, subcategory_id, confidence NUMERIC(4,3), rule_id, label_source (user, ownership, structural, recurrence, directory, ml, llm), status (parsed, auto, needs_review, confirmed, excluded), recurring_id, notes_enc | Index: (user_id, occurred_at), (user_id, category_id), (user_id, status) |
| transaction_sources | transaction_id, raw_event_id | Links merged duplicates |
| categories | id, user_id NULL for system, parent_id, level (1,2,3), name, flow_type, is_system, sort | Seeded taxonomy |
| rules | id, user_id, priority, layer, conditions JSONB, action JSONB, created_by (system, user), active, hits | See 06-CLASSIFICATION-RULES.md |
| merchant_directory | id, pattern, normalized_name, category_id, kind | Seed data, versioned |
| recurring_series | id, user_id, counterparty_id, kind (emi, sip, subscription, rent, bill, insurance, salary, other), interval (weekly, monthly, quarterly, yearly), amount_typical_paise, amount_tolerance_pct, day_of_period, next_due_on, last_seen_on, active | |
| loans | id, user_id, account_id, lender, principal_paise, emi_paise, start_on, end_on, source (excel, manual) | |
| instruments | id, isin, amfi_code, name, kind (mf, equity, etf, bond) | |
| holdings | id, user_id, instrument_id, folio_enc, units NUMERIC(18,4), value_paise, nav, as_of, source (cams, kfin, nsdl, cdsl) | |
| investment_txns | id, user_id, instrument_id, date, kind (purchase, sip, redemption, switch, dividend), units, amount_paise, matched_transaction_id | SIP confirmation link |
| other_assets | id, user_id, kind (fd, rd, ppf, epf, nps, gold, insurance, other), name, value_paise, maturity_on, premium_due_on, source (excel, manual) | |
| alerts | id, user_id, kind, ref_table, ref_id, due_at, payload JSONB, status (pending, sent, dismissed, snoozed), sent_at | |
| push_subscriptions | id, user_id, endpoint, p256dh, auth, created_at | |
| chat_messages | id, user_id, session_id, role, content_enc, tool_calls JSONB, created_at | |
| llm_usage | id, user_id, purpose (classify, chat, report), input_tokens, output_tokens, cost_micro_usd, created_at | Enforces monthly cap |
| audit_log | id, user_id, actor, action, entity, entity_id, detail JSONB, ip_hmac, created_at | Append only |
| settings | user_id, key, value JSONB | Thresholds, alert times, excel mapping |

## Seed data

- `categories`: 7 flow types, about 40 level-2 categories (see 06-CLASSIFICATION-RULES.md).
- `merchant_directory`: top Indian merchants, banks, NBFCs, AMCs, RTAs, brokers, insurers.
- `rules`: system structural rules (bank codes and keywords).

## Retention

| Data | Kept |
| --- | --- |
| raw_events.body_enc | Only for failed parses; nulled on success or after 30 days |
| Upload files | Not stored (in-memory parse) |
| Transactions, holdings | Until user deletes |
| audit_log | 2 years |
