---
name: agent-task
description: Create or modify a Arthashastra background agent (Procrastinate task) with idempotency, locking, retries and the transactional outbox pattern.
---
# Create or modify a background agent

1. Add a row to the agent catalogue in docs/05-AGENT-RUNTIME.md: name, queue, trigger, input ids, output, LLM yes/no.
2. Create `services/arthashastra/agents/<name>.py` and add the module to `import_paths` in `agents/app.py`:
   ```python
   @agent_task("<name>", queue="<queue>", entity_arg="<entity>_id")  # retries, logs and alert included
   async def <name>(<entity>_id: str) -> None:
       async with session_scope() as db:           # one DB transaction
           entity = await load_for_update(db, <entity>_id)
           if already_done(entity):                # idempotency check
               return
           result = do_work(entity)                # pure function, unit tested separately
           await save(db, result)
           await enqueue(db, next_task, [entity.id])  # same transaction, never defer_async here
   ```
   Job arguments are ids only. `agent_task` and `enqueue` are in `agents/runtime.py` (ADR 006). For a new entity argument, add its model to `ENTITIES` in `agents/alerts.py` so a failure alert reaches the right user.
3. Keep `do_work` pure and unit-tested; the task wrapper only loads, saves and enqueues.
4. Retries are fixed: first run plus 3 retries after 10 s, 60 s and 300 s, then a `job_failed` alert. A run over 600 s is cancelled and counts as a failure. Do not set your own retry strategy, and never swallow exceptions.
5. `enqueue` allows one waiting job per entity (queueing lock `<name>:<id>`). Serial work per account (balance checks) also needs `lock=f"account:{account_id}"`; do not put a `lock` on periodic jobs.
6. Periodic agents add `@app.periodic(cron="...", tzinfo="Asia/Kolkata")` above `@agent_task(..., queue="periodic", queueing_lock="<name>")`, take `timestamp: int`, and fan out one job per user.
7. Never block the event loop: no sync database, file or network calls, no `time.sleep`, and no long CPU work in the coroutine (use `anyio.to_thread.run_sync`). A blocked loop stops every job, the 600 s timeout and the worker heartbeat, so the job looks stalled.
8. Never log exception messages or values from the entity; the wrapper logs job id, agent, entity id, duration and error type.
9. Integration test with a real worker (`tests/integration/queueing.py`): run the job twice and assert no duplicates; simulate a failure and assert retry then alert.
10. If the agent may call the LLM: check LLM_ENABLED and token cap, pass through `security.masking.mask_for_llm()`, record `llm_usage`.
