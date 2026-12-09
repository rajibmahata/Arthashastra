"""GET /api/v1/health: liveness, database and queue depth."""

from __future__ import annotations

from typing import Any

import structlog
from fastapi import APIRouter, Request, Response
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

STALE_AFTER_S = 600  # docs/05: alert if oldest pending job > 10 minutes

router = APIRouter()
log = structlog.get_logger()

_QUEUE_SQL = text(
    """
    SELECT count(*) AS depth,
           coalesce(extract(epoch FROM now() - min(coalesce(scheduled_at, now()))), 0) AS age
    FROM procrastinate_jobs
    WHERE status = 'todo' AND (scheduled_at IS NULL OR scheduled_at <= now())
    """
)


async def queue_stats(engine: AsyncEngine) -> dict[str, Any]:
    async with engine.connect() as conn:
        exists = (await conn.execute(text("SELECT to_regclass('procrastinate_jobs')"))).scalar()
        if exists is None:
            return {"depth": 0, "oldest_pending_age_s": 0, "stale": False}
        row = (await conn.execute(_QUEUE_SQL)).one()
    age = int(row.age)
    return {"depth": int(row.depth), "oldest_pending_age_s": age, "stale": age > STALE_AFTER_S}


@router.get("/health", tags=["system"])
async def health(request: Request, response: Response) -> dict[str, Any]:
    engine: AsyncEngine = request.app.state.engine
    try:
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
    except Exception as exc:
        log.error("health_db_failed", error_type=type(exc).__name__)
        response.status_code = 503
        return {"status": "degraded", "db": "down", "queue": None}
    try:
        queue = await queue_stats(engine)
    except Exception as exc:
        log.error("health_queue_failed", error_type=type(exc).__name__)
        response.status_code = 503
        return {"status": "degraded", "db": "up", "queue": None}
    return {"status": "ok", "db": "up", "queue": queue}
