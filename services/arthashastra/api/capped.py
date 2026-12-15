"""A route class that stops reading a request body past a limit, with or without a
Content-Length. Caddy has the same limits (infra/Caddyfile)."""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Coroutine
from typing import Any

from fastapi import HTTPException, Request, Response
from fastapi.routing import APIRoute


def capped_route(
    max_bytes: int, detail: str, before: Callable[[Request], Awaitable[None]] | None = None
) -> type[APIRoute]:
    """``before`` runs ahead of reading the body, so that a stranger cannot make the server
    hold a large one."""

    class CappedRoute(APIRoute):
        def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
            handle = super().get_route_handler()

            async def capped(request: Request) -> Response:
                if before is not None:
                    await before(request)
                chunks: list[bytes] = []
                size = 0
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > max_bytes:
                        raise HTTPException(413, detail)
                    chunks.append(chunk)
                request._body = b"".join(chunks)  # what request.body() returns from now on
                return await handle(request)

            return capped

    return CappedRoute
