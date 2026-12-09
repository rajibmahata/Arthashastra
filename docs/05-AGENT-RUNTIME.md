# 05 - Agent Runtime and Orchestration

Background agents are Python tasks run by Procrastinate workers on PostgreSQL. Each agent does one job, writes its result in the same DB transaction that enqueues the next job (transactional outbox: no lost or phantom events), and is idempotent.

## Agent catalogue

| # | Agent | Queue | Trigger | Input | Output | LLM |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | ingest | ingest | API insert of raw_event / upload | raw_event_id or upload_id | parse job(s) | No |
| 2 | parse | parse | ingest | raw_event_id | transaction (status=parsed) or parse_failed | No |
| 3 | dedup | pipeline | parse | transaction_id | merged or unique transaction | No |
| 4 | classify | pipeline | dedup | transaction_id | labels, confidence, rule_id | Only layer 7, if enabled |
| 5 | validate | pipeline | classify | account_id, transaction_id | balance gap flags, sanity alerts | No |
| 6 | recurring | periodic | nightly 01:30 IST + after classify of a candidate | user_id | recurring_series updates, next_due | No |
| 7 | portfolio | portfolio | CAS / Excel upload done; nightly SIP match | upload_id / user_id | holdings, investment_txns, SIP match | No |
| 8 | notify | periodic | daily 08:00 IST + event-driven (low balance, unusual spend) | user_id | alerts sent via web push / SMTP | No |
| 9 | insights | periodic | 1st of month 07:00 IST | user_id, month | monthly report row | Optional (narrative only) |
| 10 | reconcile | pipeline | statement upload parsed | upload_id | matched / unmatched report | No |
| 11 | retrain | periodic | weekly Sunday 02:00 IST, if >= 20 new user labels | user_id | new ML model file + eval score | No |
| 12 | housekeeping | periodic | daily 03:00 IST | - | purge raw bodies, expire tokens, vacuum stats | No |

Chat (F14) is not a background agent: it runs in the API request, calling read-only SQL tools.

## Orchestration flow

```mermaid
flowchart TD
  IN[New SMS / upload / form] --> ING[ingest]
  ING --> PAR[parse]
  PAR -->|ok| DED[dedup]
  PAR -->|fail| FAIL[parse_failed: keep encrypted body, alert template gap]
  DED -->|duplicate| MERGE[link source to existing transaction]
  DED -->|unique| CLS[classify: 8 layers]
  CLS -->|confidence >= 0.80| VAL[validate]
  CLS -->|confidence < 0.80| REV[needs_review queue]
  REV -->|user confirms| RULE[create user rule, re-apply]
  RULE --> VAL
  VAL --> REC[recurring update]
  VAL --> NOT[notify event checks]
  UP[CAS / Excel upload] --> POR[portfolio]
  POR --> NOT
  ST[Statement upload] --> PAR
  ST --> RCN[reconcile]
  CRON[Periodic schedule] --> REC
  CRON --> NOT
  CRON --> INS[insights]
  CRON --> RET[retrain]
```

## Runtime rules

1. **Idempotency:** each task takes ids, not payloads. Exception (ADR 001): statement, CAS and Excel uploads are parsed in-process in the API from in-memory bytes (the password never leaves that request); they write results and then enqueue id-only jobs (dedup, reconcile, portfolio). Natural keys: `raw_events(user_id, body_sha256)`, `transactions` dedup key `(account_id, amount_paise, direction, ref_no_hmac)` or `(account_id, amount_paise, direction, occurred_at +/- 3 min)`. Procrastinate `queueing_lock` per entity prevents double enqueue.
2. **Ordering:** `validate` for one account runs serially (Procrastinate `lock = account:{id}`) so balance continuity is checked in order. Other agents run in parallel (worker concurrency 4).
3. **Retries:** 3 retries with exponential backoff (10 s, 60 s, 300 s). After that the job is marked failed and an alert is created for the owner. No silent drops.
4. **Transactions:** an agent writes its result and enqueues the next job in one DB transaction (`procrastinate` job defer inside the same connection).
5. **Re-apply:** when a user rule is created or changed, enqueue `classify` for all matching transactions (batched 500), then `recurring` and `insights` refresh.
6. **LLM guard:** classify layer 7 runs only if `LLM_ENABLED=true`, monthly token cap not reached, and the input is masked (no account numbers, UPI IDs, names, phone numbers; merchant text and amount only). Usage logged in `llm_usage`.
7. **Observability:** structlog JSON logs with job id, agent, entity id, duration; `/health` reports queue depth and oldest pending job age; alert if oldest job > 10 minutes.
8. **Time zone:** all schedules in Asia/Kolkata; timestamps stored in UTC.

## Adding a new agent

Use the skill `.claude/skills/agent-task/SKILL.md`.
