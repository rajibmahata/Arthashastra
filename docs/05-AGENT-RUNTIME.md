# 05 - Agent Runtime and Orchestration

Background agents are Python tasks run by Procrastinate workers on PostgreSQL. Each agent does one job, writes its result in the same DB transaction that enqueues the next job (transactional outbox: no lost or phantom events), and is idempotent.

## Agent catalogue

| # | Agent | Queue | Trigger | Input | Output | LLM |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | ingest | ingest | API insert of raw_event / upload | raw_event_id or upload_id | parse job(s) | No |
| 2 | parse | parse | ingest | raw_event_id | transaction (status=parsed) or parse_failed | No |
| 3 | dedup | pipeline | parse | transaction_id | merged or unique transaction | No |
| 4 | classify | pipeline | dedup | transaction_id | labels, confidence, rule_id | Only layer 7, if enabled |
| 5 | validate | pipeline | classify | transaction_id (checks its account) | balance gap flags, sanity alerts | No |
| 6 | recurring | periodic | nightly 01:30 IST + after classify of a candidate | user_id | recurring_series updates, next_due | No |
| 7 | portfolio | portfolio | CAS / Excel upload done; nightly SIP match | upload_id / user_id | holdings, investment_txns, SIP match | No |
| 8 | notify | periodic | daily 08:00 IST + event-driven (low balance, unusual spend) | user_id | alerts sent via web push / SMTP | No |
| 9 | insights | periodic | 1st of month 07:00 IST | user_id, month | monthly report row | Optional (narrative only) |
| 10 | reconcile | pipeline | statement upload parsed | upload_id | matched / unmatched report | No |
| 11 | retrain | periodic | weekly Sunday 02:00 IST, if >= 20 new user labels | user_id | new ML model file + eval score | No |
| 12 | housekeeping | periodic | hourly | - | null SMS bodies stored over 29 days ago, delete sessions revoked or expired 30 days ago, delete audit rows over 2 years old, remove finished jobs over 7 days old | No |
| 13 | queue_monitor | periodic | every 5 minutes | - | retry stalled jobs, alert for failed jobs without one, alert if the oldest pending job is over 10 minutes | No |

Chat (F14) is not a background agent: it runs in the API request, calling read-only SQL tools.

Built so far (M5): ingest, parse, dedup, reconcile, housekeeping, queue_monitor.

- parse ends an event as `parsed` (transaction or extra source, body deleted), `ignored` (moves no money: balance only, mandate setup, upcoming or declined; body deleted) or `parse_failed` (error code, encrypted body kept, one `parse_failed` alert per sender and IST day).
- A payment with the same account, amount, direction and reference is linked to the existing transaction when parsed. dedup merges two reports within 3 minutes when exactly one has a reference, only with a known account, and never when payees or balances differ. Both hold an advisory lock per user (`agents/matching.py`). Classify is not queued until M6.
- Statements (M5): the API reads the file and stores one `raw_events` row per line, without text. A line with the reference of a known transaction joins it. reconcile (after each upload) and dedup (after each SMS) then join a statement line with the SMS of the same account, amount and direction at most one day apart, when exactly one fits on each side and references and balances do not differ. Anything else is listed by `/validation/status`.
- CLI: `requeue` queues events still `received` that have no job (M3 left them so; a purged body becomes `parse_failed` `body_expired`); `reparse` parses failed events again after a template fix.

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

1. **Idempotency:** each task takes ids, not payloads. Exception (ADR 001): statement, CAS and Excel uploads are parsed in-process in the API from in-memory bytes (the password never leaves that request); they write results and then enqueue id-only jobs (dedup, reconcile, portfolio). Natural keys: `raw_events(user_id, body_hmac)`, `transactions` dedup key `(account_id, amount_paise, direction, ref_no_hmac)` or `(account_id, amount_paise, direction, occurred_at +/- 3 min)`. Procrastinate `queueing_lock` per entity prevents double enqueue.
2. **Ordering:** `validate` for one account runs serially (Procrastinate `lock = account:{id}`) so balance continuity is checked in order. Other agents run in parallel (worker concurrency 4).
3. **Retries:** the first run plus 3 retries, after 10 s, 60 s and 300 s (`agents.runtime.AgentRetry`). After that the job is marked failed and a `job_failed` alert is created for the user of the entity, or for the first created user when there is none (scheduled work). One alert per agent, entity and IST day. The queue monitor also writes the alert for any failed job that has none. No silent drops.
4. **Transactions:** an agent writes its result and enqueues the next job in one DB transaction: `agents.runtime.enqueue(db, task, ids)` defers on the psycopg connection of the SQLAlchemy session, inside a savepoint so that a queueing lock clash (`agent:entity_id`, one waiting job per entity) does not abort the transaction (ADR 006).
5. **Re-apply:** when a user rule is created or changed, enqueue `classify` for all matching transactions (batched 500), then `recurring` and `insights` refresh.
6. **LLM guard:** classify layer 7 runs only if `LLM_ENABLED=true`, monthly token cap not reached, and the input is masked (no account numbers, UPI IDs, names, phone numbers; merchant text and amount only). Usage logged in `llm_usage`.
7. **Observability:** structlog JSON logs with job id, agent, entity id, attempt, duration and the error type only (never the error message, which can quote data); `/health` reports queue depth, oldest pending job age and failed job count; alert if the oldest pending job is over 10 minutes (`queue_stale`). The monitor runs inside the worker: if the whole worker is down, only `/health` and the container healthcheck show it.
8. **Time zone:** all schedules in Asia/Kolkata (`app.periodic(..., tzinfo="Asia/Kolkata")`); timestamps stored in UTC. A scheduled run missed by more than 10 minutes (worker down) is skipped until the next one (at most an hour for housekeeping).
9. **Stalled jobs:** a job in `doing` whose worker sent no heartbeat for 60 s is retried by the queue monitor, within the same retry limit.
10. **Worker:** `python -m arthashastra.agents.worker` (concurrency 4). Agent modules are listed in `import_paths` of `agents/app.py`. Every log line is JSON: our events pass the redaction list; Procrastinate lines carry its message text (job ids and id arguments) and the error type instead of a traceback.
11. **Timeout:** a job running over 600 s is cancelled and fails with `TimeoutError`, so it is retried and then alerted like any other failure. Agents must never block the event loop: a blocked loop stops the timeout, the other jobs and the heartbeat.

## Adding a new agent

Use the skill `.claude/skills/agent-task/SKILL.md`.

## M6 notes

- classify is queued after dedup (for the surviving transaction) and after reconcile (for statement lines). It never changes a transaction with `rule_id user.manual` or status confirmed or excluded.
- Order inside classify: layers 1 to 5 (`classify/engine.py`), the learned model (confidence at least 0.50, never an own move), then the LLM only when `LLM_ENABLED=true` and `OPENAI_API_KEY` is set. Every change is written to the audit log (actor `agent:classify`, rule id, source).
- validate raises `balance_gap` (V1, per account, once per account and day) and `unusual_spend` (V7, more than 3 times the 90 day median of the category, at least 5 earlier). It only raises alerts.
- retrain_model: Sunday 02:00 IST; a user gets a new model when at least 20 more confirmed or hand-set labels exist than the last model was trained on.
- The compose network blocks outbound traffic, so enabling the LLM is a deployment decision of the owner.
