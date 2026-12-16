"""slowapi limiter (D5). Counters are per process and reset on restart, so the failed-attempt
lockout on the user row is the durable control; this limit slows down bursts per IP.

The client IP is ``request.client.host``. uvicorn rewrites it from X-Forwarded-For only when
the request comes from the Caddy container (``--forwarded-allow-ips``, D6).
"""

from __future__ import annotations

from fastapi import Request
from slowapi import Limiter
from slowapi.util import get_remote_address

AUTH_LIMIT = "5/minute"
INGEST_LIMIT = "30/minute"
PROCESS_LIMIT = "60/minute"
SYNC_LIMIT = "120/minute"
RECOVERY_LIMIT = "3/hour"


def device_key(request: Request) -> str:
    """Rate limit key of ingest routes. The device dependency has run before the limit check."""
    return f"device:{request.state.device_id}"


limiter = Limiter(key_func=get_remote_address, headers_enabled=False)
