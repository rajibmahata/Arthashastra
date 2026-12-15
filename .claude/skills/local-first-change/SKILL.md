---
name: local-first-change
description: Add or change a data field, table or feature in Arthashastra so it works across the device database, sync, both clients and the stateless server, without the server ever storing readable financial data.
---
# Make a local-first change

1. Decide where the data lives: financial or personal -> device only (packages/core/db). Account, key or sync metadata -> server. If unsure, it goes on the device.
2. Device: add a migration in `packages/core/db/migrations` (works on expo-sqlite and sql.js), with id, hlc, deleted for synced tables; update docs/03-DATA-MODEL.md section A.
3. Sync: new tables are added to the sync registry with their conflict rule (default last-writer-wins by HLC; user-owned fields win over automatic).
4. Server: if the server must process the field, pass it in the /process/* request; do not store it. If a server column is truly needed, it must not contain financial data (schema test).
5. Older app versions: unknown fields in a sync record are kept and ignored, never dropped.
6. Tests: migration up on a copy of a populated DB; two-device sync of the new field; stateless test still green.
7. Update the UI and acceptance criteria if the user sees the change.
