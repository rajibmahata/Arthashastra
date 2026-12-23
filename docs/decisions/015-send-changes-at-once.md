# 015 Changes are sent at once, and the session renews itself

Date: 2026-12-22 (CR-058)

## Problem
The browser keeps the readable database in memory only (docs/12 section 4). It synced when it opened and never after a change, so a label or an account typed later was gone after a reload. The access token lasts 15 minutes and was never renewed, so sync and uploads then failed too.

## Decision
- Every local write calls `refresh()`, which syncs 800 ms later. Several writes together make one push. Locking, leaving the app and signing out send what is still waiting, and the browser asks before a tab with unsent changes closes.
- The web app waits for the first sync (at most 15 seconds) before it shows Home or runs the alerts.
- `freshToken(session)` renews the access token shortly before it ends. One renewal runs at a time, across tabs too, because the server treats a refresh token used twice as stolen.
- An app that has never connected seals changes under the placeholder id `local`. On connecting, `SyncEngine` seals them again under the real ids before the first push. Records already sent under the placeholder still open.

## Rejected
Keeping the readable database in browser storage: docs/12 allows only ciphertext at rest in a browser.
