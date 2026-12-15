# ADR 006: Enqueue in the same transaction, retries and failed jobs

> Superseded in part by the local-first design (docs/12-LOCAL-FIRST-KEYS-AND-SYNC.md, ADR 007). Kept for history; check ADR 007 before relying on it.

Status: accepted (plan M3 D1 to D8, owner approved 2026-12-11). Written against Procrastinate 3.12.0.

## Context
docs/05 asks that no job is lost or invented, that a failing job is retried and then reported, and that agents can run again safely. The api writes with SQLAlchemy, the queue is Procrastinate on the same PostgreSQL.

## Decision
- **Outbox without an outbox table (D3).** `agents.runtime.enqueue` takes the raw psycopg connection of the SQLAlchemy session and passes it to `job_manager.batch_defer_jobs_async(connection=...)`. The job rows commit or roll back with the data.
- **One waiting job per entity.** Queueing lock `agent:entity_id`. A clash raises inside PostgreSQL and would abort the whole transaction, so the insert runs in a savepoint. The normal case is one insert for the whole batch; only after a clash are jobs added one by one.
- **Retries (D4).** A small retry strategy with the delays 10, 60 and 300 seconds. The built in `RetryStrategy` has no way to express them.
- **Failure alert.** The task wrapper writes `job_failed` on the last attempt. The queue monitor repeats this for every failed job without an alert, which covers unknown tasks, a worker that keeps dying and a database error while writing the alert. Both name the same row, so there is one alert per agent, entity and IST day.
- **Timeout.** Every agent run is limited to 600 seconds (`asyncio.timeout`). The `TimeoutError` takes the same retry and alert path. It needs a free event loop.
- **Housekeeping is hourly** and nulls bodies older than 29 days, so that the hard limit of 30 days holds even if some runs are missed (changed after code review; the plan said daily at 30 days).
- **Error text stays inside.** The wrapper raises `JobError(<type name>) from None`, because Procrastinate logs tracebacks and a message can quote the data being handled.
- **Stalled jobs.** Found by worker heartbeat (`get_stalled_jobs(seconds_since_heartbeat=60)`), retried by the queue monitor, failed after the retry limit.
- **No `lock` on periodic jobs.** A job left in `doing` would hold the lock and stop the monitor that has to free it. They have a queueing lock only.
- **Own worker entry point** (`python -m arthashastra.agents.worker`), so that our events pass the redaction list and Procrastinate records are written as JSON lines without tracebacks.

## Consequences
- The enqueue helper depends on `AsyncConnection.get_raw_connection().driver_connection` being a psycopg connection. Changing the driver means changing this.
- Finished jobs, failed ones included, are removed after 7 days, so the failed count in `/health` is a 7 day figure. The alert is the lasting record.
- Procrastinate defers a missed scheduled run only if it is less than 10 minutes late; the next hourly run catches up. A worker that is down for a day or more can still leave a body past 30 days until it returns.
- Removing old periodic jobs is safe: the Procrastinate delete trigger unlinks `procrastinate_periodic_defers.job_id` (tested).
- Upgrading Procrastinate needs its SQL migrations: `db.migrate` applies the queue schema only when it is absent.
