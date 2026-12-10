"""slowapi limiter (D5). Counters are per process and reset on restart, so the failed-attempt
lockout on the user row is the durable control; this limit slows down bursts per IP.

The client IP is ``request.client.host``. uvicorn rewrites it from X-Forwarded-For only when
the request comes from the Caddy container (``--forwarded-allow-ips``, D6).
"""

from __future__ import annotations

from slowapi import Limiter
from slowapi.util import get_remote_address

AUTH_LIMIT = "5/minute"

limiter = Limiter(key_func=get_remote_address, headers_enabled=False)
