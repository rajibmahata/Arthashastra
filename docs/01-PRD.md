# 01 - Product Requirements

## Goal

One place that shows where every rupee goes (spending, EMI, investment, transfers, fixed costs), what is due next, and what to change, with almost no manual entry.

## Users

| Phase | User | Install |
| --- | --- | --- |
| 1 | Owner only | PWA + Android companion APK from own site |
| 2 | 3 to 5 testers | Same |
| 3 | Public beta (salaried Indian users with EMIs, SIPs, several cards) | PWA for all; Android companion optional |

## Features

| ID | Feature | Phase |
| --- | --- | --- |
| F1 | Account setup: register own bank accounts, cards, wallets, UPI IDs (last 4 digits / hashed) | 1 |
| F2 | SMS capture via Android companion: bulk history import, then new messages; bank senders only | 1 |
| F3 | Bank and card statement upload: PDF (incl. password protected, and without table lines), XLSX, XLSM, XLS, ODS, CSV, TSV, text, HTML, XML and a ZIP with one of them; own payment lists; the app finds out what a file is | 1 |
| F4 | Manual transaction form | 1 |
| F5 | Parsing and bank short-code decoding into structured transactions | 1 |
| F6 | Deduplication across SMS, statements and manual entries | 1 |
| F7 | Three-level classification (flow type, category, subcategory) with rules, ML, optional LLM, review queue | 1 |
| F8 | Validation: balance continuity, statement reconciliation, cross-checks, sanity alerts | 1 |
| F9 | Recurring detection: EMIs, SIPs, subscriptions, rent, bills, mandates; next due dates | 1 |
| F10 | Investment tracking from CAS (CAMS, KFintech, NSDL, CDSL) and a tracker of assets and loans in any sheet format; net worth; SIP confirmation | 1 |
| F11 | Alerts (Android local notifications; PWA on open): dues, card bills, renewals, maturities, low balance, unusual spend, monthly report | 1 |
| F12 | Dashboard: monthly money flow, left to spend, savings rate, due in 7 days | 1 |
| F13 | Monthly insight report | 2 |
| F14 | Chat agent over own data (device SQL tools, exact numbers) | 2 |
| F18 | Local-first storage with encrypted sync across devices | 1 |
| F19 | Password-derived keys, password change, admin-approved recovery or personal recovery code | 1 |
| F20 | Admin panel for recovery requests and users | 1 |
| F15 | iPhone Apple Shortcut forwarding endpoint | 2 |
| F16 | Export (CSV/XLSX) and permanent delete | 1 |
| F17 | Multi-user accounts and onboarding | 3 |

## Money, reading and upload requirements (CR-063)

Found by checking the whole application on 2026-12-23. Each was a gap and is now a requirement with a test (docs/09, AC-G).

| ID | Area | Requirement |
| --- | --- | --- |
| G1 | Payment | One payment is counted once, whichever comes first: the message, the statement or the own list. A label made by a rule never stops two records of one payment from joining; your own label moves over |
| G2 | Payment | The same statement in another format (PDF, then Excel) adds nothing |
| G3 | Payment | Money arriving on a credit card is a bill payment or a refund, never income |
| G4 | Payment | Left to spend is income minus spend plus refunds, the same on Home, the payments page, the report, needs and wants, and Ask |
| G5 | Payment | Own account moves pair by the same reference number first (5 days), then by amount within 2 days, or 4 when a weekend lies between |
| G6 | Payment | A loan in the tracker is money owed, and is taken away from net worth |
| G7 | Payment | Two tracker rows with one name, two equal fund purchases on one day, and one share in two demat accounts are all counted |
| G8 | Payment | A SIP is confirmed when the purchase is lower only by stamp duty |
| G9 | Payment | The balance check follows time, not the text of the time |
| G10 | Reading | A bank message that only states the balance updates the balance of the account |
| G11 | Reading | Statements are read with other header words, date and amount styles, Dr and Cr marks, several sheets, and PDFs without table lines. A file is read exactly or refused with a reason |
| G12 | Upload | Every file format in F3 is accepted on the phone and in the browser, with a password where the format has one |
| G13 | Upload | The app finds out what a file is: statement, CAS, own payment list or tracker |
| G14 | Upload | An own payment list becomes payments, with its categories. Payments already known are linked, not added |
| G15 | Upload | Every account in one statement file can be read, one after the other |
| G16 | Upload | A tracker with changed columns asks for the columns again, and sheets that were not read are named |
| G17 | Upload | A full account number in a tracker name is cut to its last 4 digits before it is stored |
| G18 | Payment | Both sides of a move change together. When it is not clear which payment is the other side, the app asks. A payment that names a shop or another person is never joined by amount alone |
| G19 | Payment | A move known from one side counts once. You can name the other account, and both balances follow |
| G20 | Payment | A credit card bill paid from the bank, and a wallet top up, are moves when that card or wallet is in the app. What is owed on cards is taken away from net worth |
| G21 | Payment | Only the fee of a transfer is spending. A payment that came back is a refund. Cash put back in the bank is not income while cash is tracked |
| G22 | Payment | Money labelled as lent, and its return, has its own line outside income and spending |
| G23 | Recurring | Rent, family, house help, two payments to one payee, bills that change, a missed month, half yearly and yearly payments, loan EMIs and premium dates are found. Habits such as food and shopping are not commitments |
| G24 | Recurring | Every entry opens with its payments, and can be added, changed, marked paid, stopped or removed. Your changes stay |
| G25 | Payment | A payment or income of the last two days of a month can count in the next month, from its popup, a small button in the log or a card at the month end. The bank date stays |
| G26 | Payment | A payment can be made an expense, with its category, or a credit card bill in one tap, also when the app read it as money received. A card bill is never income, and is not counted on top of the purchases on that card unless you say so. With no purchase of that card in the 62 days before it, the bill is an expense. The messages of the bank and of the card about one bill count once |
| G27 | Wealth | Credit cards and loans are liabilities: each is listed with a minus and taken away from net worth, also when a tracker or an account calls them something else. They are never among the assets. Each section has a total, a graph shows own against owe, and tips explain it the first time |
| G28 | Payment | A message that only announces a payment, such as an autopay alert, is never recorded. One saved by an older version is crossed out and counts nowhere. Any payment can be marked "Not a payment" by hand and put back |
| G29 | Reading | A payee whose name starts with a number is read, without the store number in front. The name of a payee can be changed for one payment or for all payments to that payee |
| G30 | Payment | An automatic debit for which the bank names no one is labelled once, and the label is remembered for the same account and amount only, never for every such debit |
| G31 | Accounts | Every detail of an account and its UPI IDs is changed where it stands. Check balance opens the dialler with the number the bank prints on its own website, and the SMS reply updates the balance. A bank without a confirmed number gets a note and a link to its page |
| G32 | Activity | A day can be picked in a small calendar at the top of Activity. The list and its totals then show that day only, and the whole month when no day is picked |
| G33 | Payment | A question about a likely duplicate shows both payments with their times and why the app asks, answers a tap at once with a loader and a tick, and offers to mark all of them in one reviewed list that can be undone |
| G35 | Alerts | Upcoming investments have their own alert and a pop-up on Home. A shop paid on the same day of most weeks gets a note with its usual cost and an optional plan, never advice to stop. Alerts leave by themselves once paid or no longer true, and every rule is listed with a switch |
| G36 | App updates | When Google Play can install a newer version, the phone says so once in a notification with its short release note, and Home shows it with an Update button. After an update both say what is new. A version that is still in review is never announced |
| G36 | Recurring | Recurring expenses and recurring investments are two sections with their own totals, grouped by purpose. Regular shops for daily needs are in the expenses with a usual month. The purpose of an item can be changed, and its payments change with it. What the app cannot label is in neither total until you choose |
| G37 | Report | The monthly report opens from Home, Activity, the account menu and the laptop side list. It shows the month with graphs and details, with the totals of Home and the recurring costs of the Recurring page, and becomes a PDF in one standard layout. The PDF is made on the device, names no payee unless asked to, and never holds a full account number, a UPI ID or a note |
| G38 | Recurring month by month | The Recurring page shows one month at a time: the total, what is paid and what is still to come, with the last payment of each item. A past month shows what was really paid and how it differs from the month before. A graph compares the last 6 months. The monthly report shows the same figures |
| G34 | Own accounts | A transfer between two accounts of yours never counts as income or spending, also when the bank names only the account number, tells one credit in two messages or reports one side only. Both balances move once. A payment to an account that is not yours is spending, also when the bank confirms that it arrived |
| G39 | Own accounts | Own account in the payment popup lists your accounts at once, with the payments that fit first and the chosen account ticked. One tap moves both balances, another tap changes the account, and Undo takes all of it back. A link opens that account on the Accounts page, and back returns to the list |
| G40 | Never miss a bill | A bill is told about 3 days before, on the day, and 1, 3 and 7 days after it until it is paid, and earlier for one that comes a few times a year. The amount, the least to pay and the due date of a card bill or an EMI come from the message of the bank, read on the phone. Home lists the bills of the month as late, due and paid, with "Paid" and Undo. The app asks once whether a bill it saw once or twice comes again, and on which day a loan is due |
| G41 | Guided CAS | The CAS upload page says in short what a CAS is and how to get one: from CDSL, from NSDL, or for mutual funds only from CAMS or KFintech. Each has three steps, a button to the official page and how the password is made. The app never asks for a one time code |

Known and not built: photos and scanned PDFs (no exact reading), XLSB, Word and OFX files, dates written as 20261201 or month first (they can be misread), messages in a foreign currency, removing sold holdings or old tracker rows.

## Out of scope

- Moving money, paying bills, any write access to banks.
- Buy or sell recommendations for funds or stocks.
- Account Aggregator integration (needs a regulated partner; phase 3+ option).
- Subscription billing (not in scope now).

## Non-functional requirements

| Area | Requirement |
| --- | --- |
| Privacy | Financial data stored only on user devices; server holds ciphertext and account data only; SMS filtered on the phone; processing stateless |
| Security | Field-level AES-256-GCM for PII; 2FA; see 07-SECURITY.md |
| Accuracy | >= 95% correct classification on monthly 50-sample audit |
| Performance | SMS batch of 500 processed end to end < 60 s on a 2 vCPU VPS; dashboard API p95 < 300 ms |
| Footprint | All containers together < 1.5 GB RAM idle |
| Cost | Added running cost < INR 100 per month |
| Availability | Single VPS; daily encrypted backup; restore tested monthly |
| Language | English UI; INR formatting (lakh / crore grouping) |
