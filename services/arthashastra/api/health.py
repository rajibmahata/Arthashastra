"""GET /api/v1/health: liveness and database."""

from __future__ import annotations

from typing import Any

import structlog
from fastapi import APIRouter, Request, Response
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

router = APIRouter()
log = structlog.get_logger()


@router.get("/health", tags=["system"])
async def health(request: Request, response: Response) -> dict[str, Any]:
    engine: AsyncEngine = request.app.state.engine
    try:
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
    except Exception as exc:
        log.error("health_db_failed", error_type=type(exc).__name__)
        response.status_code = 503
        return {"status": "degraded", "db": "down"}
    return {"status": "ok", "db": "up"}
