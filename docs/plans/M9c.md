# Plan M9c - Tab screens on local data

Lead: frontend-engineer. Support: client-core-engineer. Branch: `m9c-tab-screens` (off main, after M9a and M9b).
Done when (docs/10): AC4.1 and AC12.x pass; design baselines approved.

## What is built

| Where | What |
| --- | --- |
| `packages/core/src/views` | Read models, pure queries over the device database, no writes: `homeView` (income, spending groups, left over, dues, agent notes), `activityList` (filter, search), `recurringView` (commitments as a monthly equivalent, radar, upcoming), `wealthView` (net worth, holdings, bank balances), `alertList`. `monthRange` uses IST calendar months |
| `packages/core/src/views/demo.ts` | `seedDemo`: one invented dataset written through the sync engine, then the real recurring agent finds the series. Used by tests, design QA and screenshots only |
| `apps/client/lib/device.tsx` | `DeviceProvider`: opens the database (sql.js, in memory), migrates, loads the system categories, syncs with the server on open. `useView(read)` re-reads after every change |
| `apps/client/lib/sync-link.ts` | Registers this browser once as a device, reads the user id from the access token, builds the sync API |
| `apps/client/app/(tabs)` | Home, Activity, Recurring, Wealth, Alerts (the fifth tab until M12) with the shared bottom bar. `TabScreen` gives each one the header, bell with count, avatar, loading, error and not-synced states |
| `apps/client/app/sources.tsx` | Avatar target. Holds sync status, Sync now, Change password, Lock, Sign out until M9d builds the real page |
| Tests | vitest `views.test.ts` (14 tests); Playwright `e2e/auth.mjs` now also tours every tab. Two runs: the real build (a new account shows empty tabs and syncs with the real API) and a demo build (`EXPO_PUBLIC_DEMO=1`, every tab with data, light and dark, axe on each) |

## Decisions (flagged)

| # | Decision | Why |
| --- | --- | --- |
| D1 | The PWA database lives in memory and is rebuilt from the encrypted sync records on unlock. Locking drops it | Matches docs/12: nothing readable stays behind. Persisting an encrypted copy in the browser is a later choice |
| D2 | Until the upload flows exist (M9d), a new account has no data, so the tabs show their empty states | Nothing to import yet. The demo build proves the screens with data |
| D3 | Spending is grouped: Fixed costs (EMIs, rent, bills, subscriptions, insurance), Investments, Food and daily, Shopping and fun, Transfers, Other. Own moves and refunds are neither income nor spending | Follows docs/11 (Transfers segment, "Investments" not "SIP") |
| D4 | "Fixed costs" excludes SIPs; SIPs are listed on their own row | docs/11 section 3 (Recurring) |
| D5 | Loans on Wealth are the amount sanctioned, with a note saying so. Net worth = holdings + other assets + bank balances - loans sanctioned | The app knows the EMI and the sanctioned amount, not what is left to pay. A wrong "outstanding" would mislead more than a labelled one |
| D6 | Filter chips are radios in a radio group (single choice); the Activity filter "Needs a label" doubles as the review queue until S1 exists | Correct semantics for a single choice. Agent card "Review actions" opens it |
| D7 | Rows are buttons only when they do something. Their accessible name is their visible text | axe rule label-content-name-mismatch. Transaction detail (S2) and holding detail do not exist yet |
| D8 | Tabs that are not showing render nothing | The tab navigator keeps screens mounted, so a screen reader would read all five |
| D9 | `Gate` redirects with an effect and keeps the navigator mounted | Swapping the navigator for a Redirect element made the app restart from its last screen once more screens existed (found by the e2e) |
| D10 | Alert wording is shared with the Android notification, with the rupee sign on screen | One source of words |

## Deviations from the Stitch references (for the owner to approve)

| Screen | Stitch | Built | Why |
| --- | --- | --- | --- |
| All | Logo tile next to the wordmark; initials in the avatar | Wordmark only; avatar shows the first two letters of the email | No real name is stored on the device |
| Home | Savings badge with a change versus last month; "Agent says" with 2 actions | Badge shows percent saved this month only; agent notes come from this device's data | No history comparison yet |
| Home | Month chevrons | Same, labelled "Previous month" and "Next month" | docs/11 |
| Recurring | "Mark something recurring" button; Calendar view | Not built; Calendar shows a "coming soon" note | S4 is a separate gap screen |
| Activity | Quick chips on unlabelled rows that create a rule | Not wired | Needs the transaction detail and rule preview (M9d) |
| Wealth | Tappable holdings | Not tappable | Phase 2 per docs/11 |

## Not verified

- Android, SQLCipher, background sync: M10. The database adapter here is sql.js (web only); `lib/device.tsx` imports it directly.
- Pixel comparison against the Stitch PNGs: made by eye from the screenshots in `apps/client/design-qa/tabs`. No visual baselines are committed yet: the owner approves the first set.
- Writes from the UI (labelling, rules, dismiss across devices) beyond Alerts dismiss and snooze.
- Long lists: the Activity list is capped at 200 rows with no paging.
