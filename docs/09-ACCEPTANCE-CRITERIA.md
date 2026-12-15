# 09 - Acceptance Criteria (Definition of Done per feature)

Each criterion maps to an automated test id. Format: Given / When / Then.

## F1 Account setup
- AC1.1 Given a new user, when they add an HDFC account ending 1234 and UPI ID name@okhdfc, then last4 and UPI ID are stored encrypted with HMAC and shown masked (xx1234). [test_accounts_encrypted]
- AC1.2 Full account numbers (more than 4 digits) are rejected with a validation error. [test_reject_full_account_number]

## F2 SMS capture
- AC2.1 Given 200 SMS on the emulator (150 bank, 30 OTP, 20 personal), when import runs, then exactly 150 reach the API and 0 OTP or personal messages are sent. [maestro_sms_filter]
- AC2.2 Re-sending the same batch creates 0 new raw_events. [test_ingest_idempotent]
- AC2.3 A new bank SMS appears as a transaction in the PWA within 60 seconds. [e2e_sms_latency]

## F3 Statement upload
- AC3.1 A password-protected PDF statement with the correct password parses all lines; the password is not present in DB, logs or disk. [test_statement_password_not_persisted]
- AC3.2 Wrong password returns a clear error and stores nothing. [test_statement_wrong_password]
- AC3.3 CSV and XLSX statements parse with the same result as the PDF for the same period. [test_statement_formats_equivalent]
- AC3.4 For every document type the user says whether the file is password protected: a password is asked only then; a locked file uploaded as not protected stores nothing and asks for the password. [test_statement_password_choice]

## F4 Manual entry
- AC4.1 A manual cash expense saves with label_source=user and appears on the dashboard. [test_manual_entry]

## F5 Parsing and short codes
- AC5.1 All golden fixtures parse to expected JSON (amount, direction, mode, last4, counterparty, ref, balance, date). [test_golden_sms]
- AC5.2 Every code in the short-code dictionary maps to a mode and plain meaning shown in the UI. [test_short_codes]
- AC5.3 An unparseable bank SMS creates parse_failed with an alert, not a crash. [test_parse_failed_path]

## F6 Dedup
- AC6.1 The same payment arriving as UPI SMS, bank debit SMS and statement line results in one transaction with three sources. [test_dedup_three_sources]
- AC6.2 Two genuine payments of the same amount to the same merchant 10 minutes apart with different refs stay two transactions. [test_dedup_no_false_merge]

## F7 Classification
- AC7.1 Accuracy on the labelled set >= 95%; own_move and emi >= 99%. [make accuracy]
- AC7.2 A user correction with create_rule=true re-labels all matching past transactions and future ones. [test_user_rule_reapply]
- AC7.3 Card bill payments and self-transfers never appear in spending totals. [test_no_double_counting]
- AC7.4 With LLM_ENABLED=false, all features work and low-confidence items go to review. [test_llm_disabled]
- AC7.5 With LLM_ENABLED=true, the payload sent contains no account numbers, UPI IDs, names, phone numbers or PAN. [test_llm_masking]

## F8 Validation
- AC8.1 Removing one transaction from a sequence with balances raises a balance gap alert for that account and period. [test_balance_gap]
- AC8.2 Statement reconciliation lists unmatched lines on both sides. [test_reconcile_report]

## F9 Recurring
- AC9.1 Three monthly debits to Netflix of the same amount create a subscription series with the correct next due date. [test_recurring_detect]
- AC9.2 A price change from 649 to 799 keeps the series and raises a price-increase alert. [test_recurring_price_change]

## F10 Investments
- AC10.1 A sample CAMS CAS with password produces holdings matching expected JSON (units, value, ISIN). [test_cas_cams]
- AC10.2 NSDL and CDSL CAS samples produce demat holdings. [test_cas_demat]
- AC10.3 A SIP debit is marked confirmed after a CAS shows a matching purchase within 7 days. [test_sip_confirm]
- AC10.4 Excel import with saved mapping adds FD, PPF, EPF rows and updates net worth. [test_excel_import]

## F11 Notifications
- AC11.1 An EMI due in 3 days sends one web push at 08:00 IST and not again the same day. [test_alert_once]
- AC11.2 Upcoming dues greater than last known balance trigger a low-balance alert. [test_low_balance]
- AC11.3 Alerts can be dismissed and snoozed. [e2e_alerts]

## F12 Dashboard
- AC12.1 Money-flow split for a month equals the sum of transactions per flow type (excluding own_move). [test_dashboard_totals]
- AC12.2 Dashboard API p95 < 300 ms with 24 months of data (10k transactions). [perf_dashboard]

## F13 Monthly report / F14 Chat (phase 2)
- AC13.1 Report numbers equal dashboard numbers for the month. [test_report_consistency]
- AC14.1 "How much did I spend on food delivery since August?" returns the exact SQL total and lists the transactions. [test_chat_tool_total]
- AC14.2 Chat never invents numbers: every number in the answer comes from a tool result (checked by test harness). [test_chat_grounded]

## F16 Export and delete
- AC16.1 Export returns all transactions decrypted for the owner only. [test_export]
- AC16.2 Delete removes all user rows and push subscriptions; audit keeps an anonymised record. [test_delete_me]

## Security (cross-cutting)
- ACS.1 No PII column stored in plain text (schema scan test). [test_pii_columns_encrypted]
- ACS.2 Login without second factor cannot access data endpoints. [test_2fa_required]
- ACS.3 make security reports 0 high/critical issues. [make security]
