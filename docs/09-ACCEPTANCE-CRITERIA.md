# 09 - Acceptance Criteria (Definition of Done per feature)

Each criterion maps to an automated test id. Format: Given / When / Then.

## Keys, login and recovery (AC-K)
- AC-K1 Signup creates DK on the device; the server receives only salt, params, auth_key and wrapped keys; no request ever contains the password or DK in clear. [test_signup_payload_has_no_secrets]
- AC-K2 Login on a new device with the right password + TOTP unwraps DK and shows the same data as the first device. [e2e_new_device_login]
- AC-K3 Changing the password re-wraps DK only; data stays readable on all devices; the old password no longer logs in. [test_password_change]
- AC-K4 Forgot password: email code -> admin approve -> offline tool -> temporary password -> forced change -> data readable. Each step writes audit_log and the user gets emails. [e2e_admin_recovery]
- AC-K5 In "Only I can recover" mode there is no admin blob; the 24-word code restores access; the admin endpoints cannot help. [test_code_recovery_mode]
- AC-K6 Wrong passwords: 5 failures per minute are rate-limited; prelogin returns stable fake salts for unknown emails. [test_login_rate_limit_and_enumeration]
- AC-K7 Biometric unlock on Android opens the app without the password after first login; removing the fingerprint enrolment forces password login. [maestro_biometric_unlock]
- AC-K8 Thirty days after the last authenticator code, unlocking with a connection asks for the password and a code, on Android and on the web; daily use does not extend it, and without a connection the local data still opens. [test_a_code_is_needed_again_after_30_days_of_daily_use, e2e_auth]

## Sync (AC-S)
- AC-S1 A change on the phone appears on the laptop after pull; the server row contains only ciphertext. [test_sync_roundtrip_ciphertext_only]
- AC-S2 Same transaction edited on two offline devices: user label beats automatic label; otherwise the later HLC wins; no duplicate rows. [test_sync_conflicts]
- AC-S3 Delete on one device removes it on the other (tombstone). [test_sync_delete]
- AC-S4 New device restores from snapshot + later records and matches the source device row by row. [test_snapshot_restore]

## Server never stores financial data (AC-P)
- AC-P1 After calling every /process/* endpoint with fixtures, the database has no new rows, the temp directories are empty and logs do not contain any input text, amount or merchant. [test_process_endpoints_stateless]
- AC-P2 Schema scan: no server table has columns for amounts, merchants, transactions, holdings or balances. [test_server_schema_no_financial_columns]

## First time (CR-064)
- AC-F1 The phone app introduces itself at the first open only; the web opens its front page. [first-time.test.ts]
- AC-F2 A setup left in the middle continues after the app was closed, asks for the password again and never kept it. [e2e auth, first-time.test.ts]
- AC-F3 The app cannot be opened before the backup codes are ticked as saved, and the setup key is gone afterwards. [e2e auth]
- AC-F4 Home offers bank messages or a statement until something is recorded; the first upload ends at the dashboard. [e2e auth]
- AC-F5 The disclosure before the SMS question holds every fact Google Play asks for. [play-store.test.ts]
- AC-F6 On a real phone: Add Arthashastra now opens the code app with the account. [manual]
- AC-F7 The code in the picture is marked as a sample, and typing it says so. [e2e auth]
- AC-F8 On a real phone: coming back after installing a code app opens the highlighted Add Arthashastra step. [manual]

## F1 Account setup (on device)
- AC1.1 Own accounts and UPI IDs are stored in the device database and shown masked (xx1234); full account numbers are rejected. [test_accounts_masked_and_last4_only]

## F2 SMS capture
- AC2.1 Given 200 SMS on the emulator (150 bank, 30 OTP, 20 personal), exactly 150 are sent to /process/sms and 0 OTP or personal messages. [maestro_sms_filter]
- AC2.2 Re-processing the same SMS creates no duplicate transaction (source_hash). [test_capture_idempotent]
- AC2.3 A new bank SMS appears in the Android app within 30 seconds and on the laptop after the next sync. [e2e_sms_latency]

## F3 Statement upload
- AC3.1 Password-protected PDF parses fully; the password and file are not in server DB, disk or logs. [test_statement_password_not_persisted]
- AC3.2 Wrong password returns a clear error. [test_statement_wrong_password]
- AC3.3 CSV and XLSX give the same result as the PDF for the same period. [test_statement_formats_equivalent]
- AC3.4 XLS, ODS, TSV, text, HTML, XML and ZIP give the same lines too. [test_upload_formats.py]
- AC3.5 A photo, a scan and an unknown file are refused with the reason, and nothing is imported. [test_upload_formats.py]
- AC3.6 The app finds out what a file is. [test_the_kind_of_file_and_a_payment_list, e2e uploadFlow]
- AC3.7 An own payment list becomes payments with their categories; the list again adds nothing. [payment-gaps.test.ts, e2e uploadFlow]
- AC3.8 Every account of one file can be read. [test_each_account_of_one_file_can_be_read]
- AC3.9 The new upload endpoints need sign in and keep and log nothing. [test_new_upload_endpoints_need_sign_in_and_keep_nothing]

## F4 Manual entry
- AC4.1 A manual cash expense saves locally with label_source=user, syncs, and appears on the dashboard. [test_manual_entry]

## F5 Parsing and short codes
- AC5.1 All golden SMS fixtures parse to expected JSON. [test_golden_sms]
- AC5.2 Every short code maps to a mode and a plain meaning shown in Transaction detail. [test_short_codes]
- AC5.3 An unparseable bank SMS returns parse_failed; the device keeps it locally (encrypted) for retry after a template update. [test_parse_failed_path]

## F6 Dedup
- AC6.1 UPI SMS + bank SMS + statement line for one payment = one transaction with three sources. [test_dedup_three_sources]
- AC6.2 Two real same-amount payments 10 minutes apart with different refs stay two. [test_dedup_no_false_merge]

## Money totals (AC-G, CR-063) [payment-gaps.test.ts]
- AC-G1 A statement line labelled by a rule or by you joins the message that comes later, and keeps your label.
- AC-G2 A statement as PDF and then as Excel gives the same payments once; a real second payment is still added.
- AC-G3 A bill payment on a card is a move and a shop credit is a refund; neither is income.
- AC-G4 Left is income minus spend plus refunds on every screen, and the list behind it adds up to it.
- AC-G5 Own moves pair by reference within 5 days, and over a weekend within 4; salary and your own labels never pair.
- AC-G6 A balance-only message sets the balance; an older one does not replace a newer one.
- AC-G7 A tracker loan lowers net worth; two rows with one name both count.
- AC-G8 A SIP less stamp duty is confirmed, another amount is not.
- AC-G9 The 13 cases of CR-079 for moves between accounts, balances and lent money, each with the totals it must give. A second run writes nothing. [account-moves.test.ts]
- AC-G10 The four problems of CR-092, each from the message text to the income, spending, moved and balance totals, also on two devices and after a second run. [own-transfers.test.ts]

## F7 Classification
- AC7.1 Accuracy >= 95% overall, >= 99% own_move and emi. [make accuracy]
- AC7.2 A user correction with "remember" re-labels matching past and future transactions on all devices. [test_user_rule_reapply_synced]
  - For an automatic debit without a name (CR-087) it re-labels only the same account and amount. [nameless-autopay.test.ts]
- AC7.3 Card bills and self-transfers never count as spending. [test_no_double_counting]
- AC7.4 With LLM off, everything works; unsure items go to review. [test_llm_disabled]
- AC7.5 With LLM on, prompts contain no account numbers, UPI IDs, names, phone numbers or PAN (checked on device and server). [test_llm_masking]
- AC7.6 Device ML inference gives the same labels as the server model for the eval set. [test_ml_parity]

## F8 Validation
- AC8.1 Removing one transaction from a balance sequence raises a balance-gap alert. [test_balance_gap]
- AC8.2 Statement reconciliation lists unmatched lines on both sides. [test_reconcile_report]

## F9 Recurring
- AC9.1 Three monthly Netflix debits create a series with the correct next due. [test_recurring_detect]
- AC9.2 Price change 649 -> 799 keeps the series and raises an alert. [test_recurring_price_change]
- AC9.3 Rent and house help are found, and money lent and payments to a friend now and then are not. Two SIPs of one fund house are two entries. [recurring.test.ts]
- AC9.4 Bills that change and one missed month still make an entry; one extra payment does not stop it. Names written differently, and autopay without a name, are found. [recurring.test.ts]
- AC9.5 Yearly after two payments, and half yearly. Loan EMIs and premium dates from the tracker show until payments are found. Card bills are listed but not in fixed costs. [recurring.test.ts]
- AC9.6 Food and shopping are not fixed costs (a regular shop is listed apart, AC9.9). An entry goes when its payments are relabelled. [recurring.test.ts]
- AC9.7 An entry can be added, changed, marked paid, stopped, followed again and removed, and the changes stay after the next run. A run without changes writes nothing. [recurring.test.ts]
- AC9.8 Expenses and investments are never in one total, and each item stands under its purpose. [recurring-purpose.test.ts]
- AC9.9 A food or grocery shop paid in each of the last 3 full months shows a usual month, with no due date. It is never counted twice when it becomes a commitment. [recurring-purpose.test.ts]
- AC9.10 Changing the purpose relabels the payments and later ones follow. A payment without a label is in neither total until you choose. [recurring-purpose.test.ts, e2e demo]
- AC9.11 A month counts real payments in full, in the month they count in. This month also shows what is still to come, the late ones first. Expenses and investments add up to the total. [recurring-month.test.ts]
- AC9.12 A past month has nothing still to come, and each item says how it differs from the month before. An item that ended still counts in its own months, and one you stopped counts in none. [recurring-month.test.ts, recurring.test.ts (client), e2e demo]

## Autopay alerts and payee names (CR-083, CR-084)
- AC-N1 An autopay alert changes no total and no balance; the real deduction counts once. [test_sms_autopay_and_payee, autopay-and-payee.test.ts]
- AC-N2 An alert saved before is crossed out in Activity, stays so after reading messages again, and comes back with its label when you say it is a payment. One that a statement also reported is left alone. [autopay-and-payee.test.ts]
- AC-N3 "To 13250 Apollo Pharmacy" shows Apollo Pharmacy. A date, a time or a phone number is never a payee. [test_sms_autopay_and_payee]
- AC-N4 A payee renamed for all shows on old and new payments; renamed for one, only there, and reading messages again does not undo it. [autopay-and-payee.test.ts]

## Month-end payments (CR-080)
- AC-M1 A payment moved to the next month leaves every total of its month and enters every total of the next; the payments behind each total add up to it. [month-end.test.ts]
- AC-M2 Its bank date and the account balance do not change. Moving it back restores both months. [month-end.test.ts]
- AC-M3 Only payments of the last two days of a month can be moved; own moves and duplicates cannot. [month-end.test.ts]
- AC-M4 The month-end card is shown from the last two days of a month to the 7th, moves only what is ticked and does not ask twice about a payment. [month-end.test.ts, e2e]
- AC-M5 The choice syncs to the other device. [month-end.test.ts]

## Balance check (CR-088)
- AC-B1 The reply of the bank updates the balance, also over one typed before it. A reply with several accounts updates each. [balance-check.test.ts]
- AC-B2 A reply without an account number is used only within 30 minutes of a check, and only when that bank has one account in the app. [balance-check.test.ts]
- AC-B3 Every number and link belongs to a page on the website of that bank. The app opens the dialler and never calls or sends by itself, so it has no call permission. [balance-check.test.ts, play-store.test.ts]
- AC-B4 Details and UPI IDs are edited in place; a full account number is refused. [balance-check.test.ts, e2e]

## One day of Activity (CR-089)
- AC-D1 With a day picked, the list holds only the payments of that IST day; with none, the whole month. [activity-day.test.ts, e2e demo]
- AC-D2 The totals of the days of a month add up to the totals of the month, and the payments behind them agree. [activity-day.test.ts]
- AC-D3 A dot marks exactly the days that have something to list, for the filter and search in use. [activity-day.test.ts]
- AC-D4 The calendar fits a screen of 320 x 568. [e2e demo]

## F10 Investments
- AC10.1 CAMS CAS sample gives expected holdings. [test_cas_cams]
- AC10.2 NSDL and CDSL samples give demat holdings. [test_cas_demat]
- AC10.3 SIP confirmed after CAS shows a matching purchase within 7 days. [test_sip_confirm]
- AC10.4 Excel import with saved mapping updates net worth. [test_excel_import]

## F11 Alerts
- AC11.1 EMI due in 3 days: Android local notification at 08:00 IST once, even if the app was closed. [maestro_alert_background]
- AC11.2 Upcoming dues above last known balance trigger a low-balance alert. [test_low_balance]
- AC11.3 Alerts can be dismissed and snoozed; state syncs. [e2e_alerts]
- AC11.4 A shop paid on most Sundays is announced once on Saturday at 18:00 with its usual range and monthly cost, in words that never say to stop. [alert-rules.test.ts]
- AC11.5 A SIP due in 3 days shows as an upcoming investment and pops up once on Home. [alert-rules.test.ts, e2e demo]
- AC11.7 With the app closed and notifications allowed, investments, bills and regular shops still notify, naming no payee and no amount, and only once. [alert-rules.test.ts]
- AC11.6 A paid, stopped or outdated alert leaves the list by itself. [alert-rules.test.ts]

## App updates (CR-094)
- AC-U1 The version in app.json always has a short release note, in house style, that fits Google Play. [app-news.test.ts]
- AC-U2 Home shows a new version with its note, and after an update what changed, once. [app-news.test.ts, e2e demo]
- AC-U3 The phone tells once about a version Google Play can install, and once after the update, also when the app is closed. [by hand on a phone]

## F12 Dashboard
- AC12.1 Money-flow split equals the sum of local transactions per flow type (excluding own_move). [test_dashboard_totals]
- AC12.2 Dashboard renders in < 300 ms on the phone with 10,000 local transactions. [perf_dashboard_device]

## F13 / F14 (phase 2)
- AC13.1 Report numbers equal dashboard numbers. [chat.test.ts, monthly-report.test.ts]
- AC13.2 The shared PDF carries the same totals, names no payee in the summary, and never holds a full account number, UPI ID or phone number. [monthly-report.test.ts, browser run]
- AC14.1 Chat answers exact totals from local SQL tools and lists the transactions. [test_chat_tool_total]
- AC14.2 Every number in a chat answer comes from a tool result. [test_chat_grounded]

## F16 Export, backup, delete
- AC16.1 Export creates a CSV/XLSX on the device; an encrypted backup file (DK) can be imported on a fresh device. [test_export_and_backup]
- AC16.2 DELETE /me removes the account, wrapped keys, devices and sync records; devices wipe local data after confirmation. [test_delete_me]

## Admin
- AC-R1 Admin panel shows recovery requests and users; it never shows financial data (none exists on the server). [e2e_admin_panel]
