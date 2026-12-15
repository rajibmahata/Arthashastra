"""The agent runtime: retries, logging, the failure alert and the same-transaction enqueue.

- ``agent_task`` registers an agent. Its job arguments are ids only.
- ``enqueue`` writes jobs on the connection of the caller, so a job exists exactly when the data
  it belongs to is committed (plan M3 D3, ADR 006).
- A failing job runs again after 10, 60 and 300 seconds, then raises a ``job_failed`` alert.
- A job running over 10 minutes is cancelled and counts as failed. This only works while the
  event loop is free: agents must never block it.
- Exception messages never leave the wrapper: they can quote the data being handled. Logs and
  Procrastinate see the error type only.
"""

from __future__ import annotations

import asyncio
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable, Sequence
from contextlib import asynccontextmanager
from typing import Any, cast

import structlog
from procrastinate import JobContext, exceptions
from procrastinate.retry import BaseRetryStrategy, RetryDecision
from procrastinate.tasks import Task
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from arthashastra.agents import alerts
from arthashastra.agents.app import app
from arthashastra.config import Settings, get_settings
from arthashastra.db.session import make_engine, make_session_factory
from arthashastra.security.crypto import Keys

RETRY_DELAYS_S = (10, 60, 300)
# A job still running after this fails with TimeoutError and takes the normal retry path.
TASK_TIMEOUT_S: float = 600
AnyTask = Task[Any, Any, Any]

log = structlog.get_logger()
_factory: async_sessionmaker[AsyncSession] | None = None
_keys: Keys | None = None
# Name of the id argument of each agent that works on one entity.
_ENTITY_ARG: dict[str, str] = {}


class AgentRetry(BaseRetryStrategy):
    """First run plus one retry per entry of RETRY_DELAYS_S."""

    def get_retry_decision(self, *, exception: BaseException, job: Any) -> RetryDecision | None:
        if job.attempts >= len(RETRY_DELAYS_S):
            return None
        return RetryDecision(retry_in={"seconds": RETRY_DELAYS_S[job.attempts]})


class JobError(Exception):
    """What Procrastinate sees of a failed job: the type of the real error."""


def bind(settings: Settings) -> AsyncEngine:
    """Point the agents at a database. The worker does this itself on first use."""
    global _factory, _keys
    engine = make_engine(settings)
    _keys = Keys.try_from_settings(settings)
    _factory = make_session_factory(engine)
    return engine


def unbind() -> None:
    global _factory, _keys
    _factory = _keys = None


def keys() -> Keys:
    """The server keys, for agents that read or write encrypted fields."""
    if _factory is None:
        bind(get_settings())
    if _keys is None:
        return Keys.from_settings(get_settings())  # raises, naming the missing key
    return _keys


@asynccontextmanager
async def session_scope() -> AsyncIterator[AsyncSession]:
    """One database transaction: committed on success, rolled back on error."""
    if _factory is None:
        bind(get_settings())
    factory = cast(async_sessionmaker[AsyncSession], _factory)
    async with factory() as session, session.begin():
        yield session


async def enqueue(db: AsyncSession, task: AnyTask, entity_ids: Sequence[uuid.UUID]) -> int:
    """Defer one job per entity inside the transaction of ``db``. Returns the number added.

    The queueing lock ``agent:entity`` allows one waiting job per entity. A clash would abort
    the PostgreSQL transaction, so the insert runs in a savepoint.
    """
    if not entity_ids:
        return 0
    arg = _ENTITY_ARG[task.name]
    jobs = [
        task.configure(queueing_lock=f"{task.name}:{i}").make_new_job(**{arg: str(i)})
        for i in entity_ids
    ]

    async def defer(batch: list[Any]) -> None:
        async with db.begin_nested():
            raw = await (await db.connection()).get_raw_connection()
            await app.job_manager.batch_defer_jobs_async(
                jobs=batch, connection=raw.driver_connection
            )

    try:
        await defer(jobs)
        return len(jobs)
    except exceptions.AlreadyEnqueued:
        added = 0
        for job in jobs:  # rare: find out which ones are already waiting
            try:
                await defer([job])
                added += 1
            except exceptions.AlreadyEnqueued:
                pass
        return added


async def _alert(job_id: int, agent: str, args: dict[str, Any]) -> None:
    try:
        async with session_scope() as db:
            told = await alerts.job_failed(db, job_id=job_id, agent=agent, args=args)
        if not told:
            log.error("job_failed_alert_no_user", job_id=job_id, agent=agent)
    except Exception as exc:  # the queue monitor writes the alert later
        log.error(
            "job_failed_alert_not_written",
            job_id=job_id,
            agent=agent,
            error_type=type(exc).__name__,
        )


def agent_task(
    name: str,
    *,
    queue: str,
    entity_arg: str | None = None,
    priority: int = 0,
    queueing_lock: str | None = None,
) -> Callable[[Callable[..., Awaitable[None]]], AnyTask]:
    """Register ``func(**ids)`` as the agent ``name``."""

    def decorate(func: Callable[..., Awaitable[None]]) -> AnyTask:
        async def run(context: JobContext, /, **kwargs: Any) -> None:
            job = context.job
            job_id = cast(int, job.id)  # set for every job taken from the queue
            fields: dict[str, Any] = {"job_id": job_id, "agent": name, "attempt": job.attempts + 1}
            if entity_arg:
                fields["entity_id"] = kwargs.get(entity_arg)
            started = time.perf_counter()
            try:
                async with asyncio.timeout(TASK_TIMEOUT_S):
                    await func(**kwargs)
            except Exception as exc:
                error_type = type(exc).__name__
                last = job.attempts >= len(RETRY_DELAYS_S)
                log.error(
                    "job_failed" if last else "job_retry",
                    **fields,
                    duration_ms=round((time.perf_counter() - started) * 1000),
                    error_type=error_type,
                )
                if last:
                    await _alert(job_id, name, kwargs)
                raise JobError(error_type) from None
            log.info(
                "job_done", **fields, duration_ms=round((time.perf_counter() - started) * 1000)
            )

        if entity_arg:
            _ENTITY_ARG[name] = entity_arg
        return app.task(
            name=name,
            queue=queue,
            priority=priority,
            queueing_lock=queueing_lock,
            retry=AgentRetry(),
            pass_context=True,
        )(run)

    return decorate
