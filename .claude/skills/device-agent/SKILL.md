---
name: device-agent
description: Create or modify an Arthashastra device agent in packages/core/agents (dedup, label, validate, reconcile, recurring, portfolio, alerts, insights, retrain, sync, housekeeping).
---
# Add or change a device agent

1. Add or update the row in docs/05-AGENT-RUNTIME.md (device agents table): trigger, what it does, LLM yes/no.
2. Write the logic as a pure function over plain objects in `packages/core/agents/<name>.ts`; unit test it with a golden dataset (vitest).
3. Register a job in the serial queue (`core/queue`) with a stable job key (e.g. `recurring:daily:2026-12-15`) so it runs once; jobs read inside a transaction and write inside the same transaction.
4. Every row written gets a new HLC and goes to the sync outbox (handled by `db.write()`; never write SQL that bypasses it).
5. Respect user labels: never overwrite label_source=user.
6. Scheduling: Android via `expo-background-task` registration in `apps/client/background.ts`; PWA on app open and every 15 minutes while open.
7. Alerts produce rows in `alerts` and local notifications on Android (`expo-notifications`); never call a server to schedule notifications.
8. Test idempotency (run twice -> same state) and two-device sync of the agent output.
