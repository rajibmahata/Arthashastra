"""GET /api/v1/health: liveness, database and queue depth."""

from __future__ import annotations

from typing import Any

import structlog
from fastapi import APIRouter, Request, Response
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from arthashastra.agents.queue import QueueStats, read_stats

router = APIRouter()
log = structlog.get_logger()


async def queue_stats(engine: AsyncEngine) -> dict[str, Any]:
    """Counts only (plan M3 D8): the endpoint is public."""
    async with engine.connect() as conn:
        exists = (await conn.execute(text("SELECT to_regclass('procrastinate_jobs')"))).scalar()
        stats = QueueStats() if exists is None else await read_stats(conn)
    return {
        "depth": stats.depth,
        "oldest_pending_age_s": stats.oldest_pending_age_s,
        "stale": stats.stale,
        "failed": stats.failed,
    }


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
