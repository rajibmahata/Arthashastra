# 05 - Agents and Orchestration (local-first)

Agents now run in two places. Server agents are stateless functions inside API requests. Device agents run in `packages/core/agents` on the Android app (primary) and the PWA, over the local database.

## Device agents (TypeScript, packages/core/agents)

| # | Agent | Trigger | Does | LLM |
| --- | --- | --- | --- | --- |
| 1 | capture | New SMS (Android listener), share from iPhone Shortcut, upload, form | Filters bank senders, drops OTP and personal SMS, batches to /process/* | No |
| 2 | dedup | New processed transactions | Merges SMS / statement / manual copies by ref, amount, time window | No |
| 3 | label | After dedup | Applies device ML inference when the server label confidence < 0.80; else keeps server label; low confidence -> needs_review | No |
| 4 | validate | After label, per account in time order | Balance continuity, sanity checks, salary expected, EMI cross-check | No |
| 5 | reconcile | Statement processed | Matches statement rows with local transactions, lists gaps | No |
| 6 | recurring | After validate + daily | Finds chains of payments a steady interval apart (`streams.ts`), several for one payee, with one missed period allowed; loan EMIs and premium dates from the tracker; entries you added; bills the bank wrote about (`bill-notices.ts`), whose due date and amount are surer than the pattern. Next due dates, price changes. Your changes win. Writes only what changed | No |
| 7 | portfolio | CAS / Excel processed + daily | Holdings, net worth, SIP matching (same amount within 7 days) | No |
| 8 | alerts | Android background task daily 08:00 IST and on events; PWA on open | Creates alerts and shows local notifications | No |
| 9 | insights | 1st of month (or on open after it) | Monthly report numbers; optional LLM narrative via /llm/proxy with masked numbers | Optional |
| 10 | retrain | Weekly, >= 20 new user labels | Sends labelled examples to /ml/train, stores new weights if eval does not drop | No |
| 11 | sync | Any local change, app start, every 15 min when open | Encrypt and push outbox, pull and apply remote changes, snapshot monthly | No |
| 12 | housekeeping | Daily | Prune local caches, compact DB, check backup status | No |

## Server agents (Python, stateless, inside requests)

| Agent | Endpoint | Does |
| --- | --- | --- |
| parse | /process/sms, /process/statement, /process/payments, /process/detect | Bank templates, short codes, statement tables |
| investments | /process/cas, /process/excel | casparser / cas2json, Excel mapping |
| classify | /process/* and /process/classify | Rule engine layers 1-5 using the rules snapshot sent by the device; layer 7 LLM only if enabled |
| train | /ml/train | Fits TF-IDF + LogisticRegression, returns weights JSON |

## Orchestration on the device

```mermaid
flowchart TD
  IN[SMS / upload / form] --> CAP[capture]
  CAP --> API[POST /process/* - stateless]
  API --> DED[dedup]
  DED --> LAB[label]
  LAB -->|confidence >= 0.80| VAL[validate]
  LAB -->|unsure| REV[needs review]
  REV -->|user confirms| RULE[new user rule] --> VAL
  VAL --> REC[recurring]
  VAL --> ALR[alerts]
  REC --> ALR
  VAL --> SYN[sync push - ciphertext]
  CRON[daily background task] --> REC
  CRON --> ALR
  CRON --> INS[insights]
```

## Runtime rules

1. **Single writer per device:** device agents run through one serial job queue in `packages/core` (persisted in SQLite) so the database is never written concurrently; independent reads run in parallel.
2. **Idempotency:** every input has a `source_hash`; processing the same SMS or statement twice creates no duplicates.
3. **Background on Android:** `expo-background-task` (WorkManager) runs alerts, recurring and sync at least daily; local notifications via `expo-notifications` (no push server needed).
4. **PWA limits:** no reliable background; agents run on open and on a timer while open.
5. **Retries:** network calls retry 3 times with backoff; failures stay in the outbox and show a sync status badge.
6. **Server statelessness:** processing handlers must not write to the DB or disk and must not log bodies (tested in CI).
7. **LLM guard:** only via /llm/proxy, only when enabled, prompts masked on the device (no account numbers, UPI IDs, names, phone, PAN) and checked again on the server.

## Adding an agent

Device agent: skill `device-agent`. Server processing step: skill `agent-task` (stateless processing).
