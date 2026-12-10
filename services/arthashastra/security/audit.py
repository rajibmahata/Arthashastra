"""Audit log writer. The table is append only (trigger in migration 0002).

IP addresses are stored as HMAC (purpose ``audit_log.ip``), never in clear. ``detail`` passes
through the log redaction list, so a PII field name can never be written into it.
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from arthashastra.db.models import AuditLog
from arthashastra.logging import redact
from arthashastra.security.crypto import Keys


async def record(
    db: AsyncSession,
    keys: Keys,
    *,
    action: str,
    user_id: uuid.UUID | None,
    actor: str = "user",
    entity: str | None = None,
    entity_id: uuid.UUID | None = None,
    ip: str | None = None,
    detail: dict[str, Any] | None = None,
) -> None:
    db.add(
        AuditLog(
            user_id=user_id,
            actor=actor,
            action=action,
            entity=entity,
            entity_id=entity_id,
            detail=redact(detail or {}),
            ip_hmac=keys.search_key(ip, purpose="audit_log.ip") if ip else None,
        )
    )
