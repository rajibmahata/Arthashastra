"""Daily clean up inside the API process (there is no worker service in the local-first design).

Removes expired sessions, old audit rows are kept by policy (audit is append only), and expired
email codes and recovery requests.
"""

from __future__ import annotations

import asyncio
from datetime import timedelta

import structlog
from sqlalchemy import delete, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from arthashastra.db.models import EmailCode, InboxItem, RecoveryRequest, Session
from arthashastra.security.auth_service import utcnow

log = structlog.get_logger()
INTERVAL_S = 24 * 3600


async def run_once(db: AsyncSession, inbox_days: int = 14) -> dict[str, int]:
    now = utcnow()
    sessions = await db.execute(delete(Session).where(Session.expires_at < now - timedelta(days=7)))
    codes = await db.execute(delete(EmailCode).where(EmailCode.expires_at < now))
    requests = await db.execute(
        update(RecoveryRequest)
        .where(
            RecoveryRequest.status.in_(("pending", "approved")), RecoveryRequest.expires_at < now
        )
        .values(status="expired")
    )
    inbox = await db.execute(
        delete(InboxItem).where(InboxItem.created_at < now - timedelta(days=inbox_days))
    )
    await db.commit()
    return {
        "sessions": int(getattr(sessions, "rowcount", 0) or 0),
        "email_codes": int(getattr(codes, "rowcount", 0) or 0),
        "inbox_expired": int(getattr(inbox, "rowcount", 0) or 0),
        "requests_expired": int(getattr(requests, "rowcount", 0) or 0),
    }


async def housekeeping_loop(
    factory: async_sessionmaker[AsyncSession], inbox_days: int = 14
) -> None:
    while True:
        try:
            async with factory() as db:
                log.info("housekeeping", **await run_once(db, inbox_days))
        except Exception as exc:  # keep the loop alive; the next run tries again
            log.error("housekeeping_failed", error_type=type(exc).__name__)
        await asyncio.sleep(INTERVAL_S)
