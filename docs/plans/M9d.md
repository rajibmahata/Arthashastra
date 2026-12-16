# Plan M9d - Sources and settings, devices, backup, admin panel

Lead: frontend-engineer. Support: ux-designer. Branch: `m9d-sources-settings-admin` (off main, after M9c).
Done when (docs/10): AC11.3, AC16.x, AC-R1 pass.

## Split (flagged)

M9d as written in docs/10 also holds the upload flows (S5 upload, S6 Excel mapping, S7 validation status) and the lists of accounts, categories and rules, and notifications (S8 to S10). That is as much work again as this PR, so it is split:

- **M9d (this PR):** Sources hub, devices and sync (K4), security (sessions, password, lock), export and backup (AC16.1), delete account (S14, AC16.2), admin panel (K5, AC-R1).
- **M9e (next):** uploads and imports (S5 to S7), accounts and UPI IDs (S8), categories and rules (S9), notifications (S10), passkeys and the theme choice (rest of S11), transaction detail and review queue (S1, S2).

AC11.3 (dismiss and snooze alerts, synced) was delivered in M9c on the Alerts tab and is covered there.

## What is built

| Where | What |
| --- | --- |
| Server | `GET /devices` (name decrypted for the owner, platform, created, last seen; revoked hidden). `platform` on `POST /devices` (`android` or `web`). A sync push stamps the device last seen |
| `packages/core/src/account` | `api.ts` (me, sessions, devices, delete account, admin calls), `backup.ts` (CSV, sealed backup file, restore), `parseRecoveryResult` for the offline tool output. `auth.confirmPassword` checks the password on the device before anything is sent |
| `apps/client/app` | `sources` (hub), `devices`, `security`, `backup`, `delete-account`, `admin` (guarded by role) |
| Tests | vitest `account.test.ts` (8), pytest `test_devices_list`, Playwright steps: account pages, admin panel with a real pending request, delete account |

## Decisions (flagged)

| # | Decision | Why |
| --- | --- | --- |
| D1 | The backup file is the live rows of every synced table sealed with the Data Key, no user id inside | Opens on a fresh device of the same account, useless to anyone else |
| D2 | Restore only adds rows this device does not have; it never overwrites | A restore can never undo newer work |
| D3 | CSV cells that start with = + - @ get a leading quote; amounts are written by integer arithmetic | Spreadsheet formula injection; no floats for money |
| D4 | The CSV holds payee names and amounts and is not encrypted; the page says so | The person asked for a readable file |
| D5 | Delete account checks the password on the device, then sends the auth key; the server removes account, keys, devices and records, and the device forgets its id and signs out | AC16.2: a stolen token alone cannot erase the account |
| D6 | The admin panel never shows financial data: none exists on the server. Emails are masked by the server | AC-R1 |
| D7 | The panel downloads the sealed blob as a file and takes the offline tool output by paste; the tool output is checked for shape before it is sent | Keeps the admin private key off any networked machine (CLAUDE.md rule 2). Uploading a real result was not run in the browser: the server tests cover `complete` and the crypto test covers the tool |
| D8 | Upload rows on the hub say "Coming soon" | They are M9e |
| D9 | The web browser registers as a device with platform `web` | The devices list would otherwise call a browser an Android phone |

## Not verified

- Android. Browser downloads only (`download` and file picker are web helpers).
- Admin completing a recovery from the panel with real tool output (see D7).
- Passkeys, theme choice, 2FA re-setup: M9e.
- The e2e is not fully stable yet: one run in five failed at an unrelated step (forgot password) and passed on retry. Cause not found.
