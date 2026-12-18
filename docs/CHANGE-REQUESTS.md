# Change requests

Every change the owner asks for is recorded here, in the order asked, with what was done and where to find it.
Add a row when a request arrives, not when it is finished, and update the status as it moves.

How to read it: **Done** means merged to main. **In review** means a pull request is open. **In progress** means work started on a branch.
**Open** means asked, not started. **Parked** means decided to wait, with the reason. Pull requests are on
https://github.com/rajibmahata/Arthashastra/pull/N. Secrets and personal data never go in this file.

| ID | Date | Request (owner's words, shortened) | Status | Where | Notes |
| --- | --- | --- | --- | --- | --- |
| CR-001 | 2026-12-17 | Skip the iPhone pass for now and complete Android | Done | PR 22, 23 | Android release signing, install notes, USB test build |
| CR-002 | 2026-12-17 | Use the owner SMTP server for account email; update the details later | Done | PR 23 | Implicit SSL on port 465. Password lives only in a git ignored file, never in the repo |
| CR-003 | 2026-12-17 | Admin recovery key set for now, to be replaced later | Parked | `docs/runbooks/recovery-drill.md` | Replace the key pair and passphrase before real users |
| CR-004 | 2026-12-17 | A step by step page anyone can understand | Done | PR 23 | Screen "How this app works", `docs/USER-GUIDE.md` |
| CR-005 | 2026-12-17 | How long an unreadable message waits encrypted (14 days) must be a setting | Done | PR 23 | `INBOX_RETENTION_DAYS`, 1 to 90 days, and `INBOX_KEEP_FAILED` |
| CR-006 | 2026-12-17 | Send a test email, and send the APK by email | Done | none | Test email sent. The APK was not attached; a note was sent instead |
| CR-007 | 2026-12-17 | App not installed on the phone (Android 17) | Done | PR 25 | APK is valid; install over USB works. Cause on manual copy not found |
| CR-008 | 2026-12-17 | Test directly on the phone over USB | Done | PR 25 | USB test build with a local test server, runbook added |
| CR-009 | 2026-12-17 | Error on the recovery page (admin can help me recover) | Done | none | Placeholder server address in the build; fixed by the USB test build |
| CR-010 | 2026-12-17 | A good app icon for the purpose of the app | Done | PR 25 | Rupee in a ring, adaptive and themed icons, generator script |
| CR-011 | 2026-12-17 | CAS upload fails on the phone ("check your connection") | Done | PR 26, 27 | Hermes cannot build a Blob from bytes: raw multipart. Session cookie setting `COOKIE_SECURE` for test servers |
| CR-012 | 2026-12-17 | Registration fails on the VPS; validate the deploy script | Done | PR 27 | `infra/vps/check.sh pre`, `post`, `why`. The API could never send email (network). `ADMIN_EMAILS` added to the example |
| CR-013 | 2026-12-17 | Web container unhealthy on the VPS | Open | PR 27 | Diagnostics added. Waiting for `check.sh why` output from the server (web folder empty or no `index.html`) |
| CR-014 | 2026-12-17 | CI is red on main | Done | PR 28 | Test key allowlisted, node packages for the interop test, backup test permissions |
| CR-015 | 2026-12-17 | Build the APK for the VPS address | Done | none | Built for `arthashastra.learnzzy.com` (the `.example` name given is reserved and never resolves). Installed on the phone 2026-12-18 (build with polish fixes); a newer build with background sync follows |
| CR-016 | 2026-12-17 | CAS reader must import everything: shares, ETFs, REITs, gold bonds, SIPs, and show how to use it | Done | PR 30 | Reads what casparser skips and checks itself against every printed Sub Total |
| CR-017 | 2026-12-18 | Every monthly CAS upload must validate and update the values | Done | PR 30 | Checks against printed totals, value before and after, holdings no longer listed |
| CR-018 | 2026-12-18 | Invested cost and gain per fund from the CAS | Open | none | Needs a new column in the device database. Not started |
| CR-019 | 2026-12-18 | Web home page with the Android download, lab product note (no Play Store budget), data protection in short | In review | PR 31 | `/welcome` for signed out web visitors. Owner to read the data promises once |
| CR-020 | 2026-12-18 | Android bottom menu hidden by the home and back buttons; make the screens professional | In review | PR 32 | Tab bar and sheets keep clear of the system bars, readable status bar, Wealth grouped by type. Owner to name any screen that still feels wrong. The same commit is carried by the branches `sms-background-sync` and `home-dashboard`, so merge PR 32 first |
| CR-021 | 2026-12-18 | Sync automatically when a text arrives, without extra battery, using the same opt in | In progress | branch `sms-background-sync` (not pushed) | Receiver wakes only for bank senders, one batched job, no network unless a bank message arrived. Core logic and tests written; native receiver next |
| CR-022 | 2026-12-18 | Scam message validation: no scam message may be tracked in the app, and explain how | In review | PR for branch `sms-scam-validation` | Signal based screen on phone and server, shared test cases, counted never stored |
| CR-023 | 2026-12-18 | All change requests tracked in the application document | Done | this file | Rule added to `CLAUDE.md` |
| CR-024 | 2026-12-18 | Home: monthly spend by category, daily spend with a graph, tap a date for that day, and suggestions on unnecessary expenses to cut, based on the personal goal and the app goal | In progress | branch `home-dashboard` | Steps 1 (daily graph, tap a date, categories), 2 (suggestions on what to cut) and 3 (needs and wants with a monthly limit) built and tested; waiting for the owner to try them on the phone |
| CR-025 | 2026-12-18 | Understand the account from each message and add it to the accounts list (owner can delete a wrong one); a move between own bank accounts is account balance management, not an expense; track all changes with the design | In review | `docs/decisions/009-accounts-from-sms-and-own-transfers.md` | All three steps built and tested (pairing, accounts found from messages with keep, change and delete, balances and moves). Waiting for the owner to try them on the phone Done before CR-024 so totals are right. |
| CR-027 | 2026-12-18 | Product owner validates the whole site and says what is missing; product owner takes care of the project (functionality, UI and UX, security) | Done | `docs/PO-REVIEW-2026-12-18.md` | Verdict not ready for testers; gaps listed in four groups with the next 10 things to build. The items in it become new requests once the owner chooses |
| CR-028 | 2026-12-18 | Statement upload says Add an account first. It should not: read the bank and account from the statement itself and let the app store the account (the owner can still edit or delete it) | In review | statement-account branch | Plan sent to the owner: the server reads bank name and last 4 digits from the statement header, the app finds or adds the account, an Account picker stays only as a fallback |
| CR-034 | 2026-12-18 | Understand messages and create or link accounts, with checks for unusual payments (fraud) using small scikit-learn models or nearest neighbours | Built, awaiting phone check | #43 | Proof of concept done (decision 010); rules shipped as explainable unusual payments. IsolationForest later when there is more data |
| CR-035 | 2026-12-18 | Option to add cash expenses | Built, awaiting phone check | #43 | cash.ts with cash in hand and the ATM switch |
| CR-036 | 2026-12-18 | Home graphs do not look good; all expenses linked with details | Built, awaiting phone check | #43 | Redesign of daily and category charts, tap through to payments |
| CR-037 | 2026-12-18 | UI and UX review for personal finance, more effective and easy to understand | Built, awaiting phone check | #43 | Concrete fixes listed in the pull request |
| CR-038 | 2026-12-18 | Better analytics from small data; nothing missed (small amounts, charges, fees) | Built, awaiting phone check | #43 | Audit of rounding and hidden rows |
| CR-039 | 2026-12-18 | The same expense shows more than once. The details of a transaction must show which message it was read from: who sent it, the date and time, and the message text, so it can be checked | In review | PR 45 | New card Where this came from on the transaction details. Message text kept on the phone that read it only (never synced), account numbers masked. Older payments get their message on the next inbox read |
| CR-040 | 2026-12-18 | Phone back button on a transaction opened from Activity goes to Home; it should go back to Activity | In review | #46 | The phone back button now does what the back arrow does on every sub page, and a transaction returns to the screen that opened it (Activity keeps its filter, Home, Ask) |
| CR-041 | 2026-12-18 | Daily spend graph does not look good; make it a nice graph | In review | PR 47 | Drawn with SVG (already a dependency): round gridlines with short money labels, rounded bars, dashed average line with its value, amount over the biggest or picked day, Today marker, empty days as dots |
| CR-042 | 2026-12-18 | Make the Home dashboard more attractive and eye catching, a place to manage expenses | In review | #48 | Teal hero with left to spend, per day amount and a pace ring; quick actions; agent insights as swipe cards; category tiles with share rings and change chips; savings card; 7 day due strip |
| CR-043 | 2026-12-18 | Make the other pages look like the Home dashboard (picked from mockups) | In review | #49 | Shared teal hero, icon tiles, share rings, day headers and status chips (`ScreenParts`); Activity grouped by day with money in and out; Transaction hero with label confidence ring; Recurring hero, week strip and commitment tiles; Wealth hero with where-it-sits tiles; Ask hero and question tiles; Upload hero and drop area; Sources hero and tiled rows |
| CR-044 | 2026-12-18 | Android APK link at arthashastra.learnzzy.com/downloads/arthashastra.apk does not download or install | In review | pending | Cause: no APK was ever published, and the web container answered every unknown path with index.html (200, 1640 bytes of HTML named .apk). Fix: `/downloads/*` is real files only (404 when missing, APK content type); the front page and install page hide the download and say it is not published until a real `.sha256` is there. The APK itself still has to be built and copied to `infra/web-dist/downloads/` by the owner (docs/runbooks/android-release.md) |

## Standing items the owner has to do

Before real users: replace the admin recovery key pair and passphrase; back up the Android signing key folder and the admin key folder in two
offline places; decide whether signup reads as open (`ALLOW_SIGNUP`); real iPhone pass; offsite backup; accuracy gate needs 200 or more
labelled transactions.
