---
name: agent-task
description: Create or modify a Arthashastra background agent (Procrastinate task) with idempotency, locking, retries and the transactional outbox pattern.
---
# Create or modify a background agent

1. Add a row to the agent catalogue in docs/05-AGENT-RUNTIME.md: name, queue, trigger, input ids, output, LLM yes/no.
2. Create `services/arthashastra/agents/<name>.py`:
   ```python
   @app.task(queue="<queue>", retry=RetryStrategy(max_attempts=3, exponential_wait=10), queueing_lock="<name>:{entity_id}")
   async def <name>(entity_id: str) -> None:
       async with session_scope() as s:          # one DB transaction
           entity = await load_for_update(s, entity_id)
           if already_done(entity):               # idempotency check
               return
           result = do_work(entity)               # pure function, unit tested separately
           await save(s, result)
           await next_task.defer_async(entity_id=entity_id)  # same transaction
   ```
3. Keep `do_work` pure and unit-tested; the task wrapper only loads, saves and enqueues.
4. Serial work per account (balance checks) uses `lock=f"account:{account_id}"`.
5. Periodic agents use `@app.periodic(cron="...")` in Asia/Kolkata and fan out one job per user.
6. On final failure create an `alerts` row (kind=job_failed) and log with structlog (job id, agent, entity id). Never swallow exceptions.
7. Integration test with testcontainers PostgreSQL: run the job twice and assert no duplicates; simulate a failure and assert retry then alert.
8. If the agent may call the LLM: check LLM_ENABLED and token cap, pass through `security.masking.mask()`, record `llm_usage`.
