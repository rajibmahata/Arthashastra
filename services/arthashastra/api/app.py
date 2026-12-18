"""FastAPI app factory."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from arthashastra.api import health
from arthashastra.api.errors import install_error_handlers
from arthashastra.api.routers import admin, auth, devices, inbox, learn, me, recovery
from arthashastra.api.routers import keys as keys_router
from arthashastra.api.routers import process as process_router
from arthashastra.api.routers import sync as sync_router
from arthashastra.config import Settings, get_settings
from arthashastra.db.session import make_engine, make_session_factory
from arthashastra.logging import configure_logging
from arthashastra.security.crypto import Keys
from arthashastra.security.housekeeping import housekeeping_loop
from arthashastra.security.ratelimit import limiter

# Environments where a missing key must stop the process instead of disabling sign-in.
_STRICT_ENVIRONMENTS = {"prod", "production", "staging"}


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    configure_logging()
    engine = make_engine(settings)
    keys = Keys.try_from_settings(settings)
    strict = settings.environment.lower() in _STRICT_ENVIRONMENTS
    if strict and not settings.cookie_secure:
        raise RuntimeError("COOKIE_SECURE=false is not allowed in prod or staging")
    if keys is None and strict:
        Keys.from_settings(settings)  # raises KeyConfigError naming the missing key

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        task = asyncio.create_task(
            housekeeping_loop(app.state.session_factory, settings.inbox_retention_days)
        )
        try:
            yield
        finally:
            task.cancel()
            await engine.dispose()

    # OpenAPI and docs stay on in dev for the contract tests, off in production.
    app = FastAPI(
        title="Arthashastra API",
        version="0.0.1",
        lifespan=lifespan,
        docs_url=None if strict else "/docs",
        redoc_url=None if strict else "/redoc",
        openapi_url=None if strict else "/openapi.json",
    )
    app.state.settings = settings
    app.state.engine = engine
    app.state.session_factory = make_session_factory(engine)
    app.state.keys = keys
    limiter.enabled = settings.rate_limit_enabled
    limiter.reset()
    app.state.limiter = limiter
    if settings.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origins,
            allow_credentials=True,
            allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
            allow_headers=["Authorization", "Content-Type"],
        )
    install_error_handlers(app)
    app.include_router(health.router, prefix="/api/v1")
    app.include_router(auth.router, prefix="/api/v1")
    app.include_router(me.router, prefix="/api/v1")
    app.include_router(devices.router, prefix="/api/v1")
    app.include_router(keys_router.router, prefix="/api/v1")
    app.include_router(recovery.router, prefix="/api/v1")
    app.include_router(admin.router, prefix="/api/v1")
    app.include_router(process_router.sms_router, prefix="/api/v1")
    app.include_router(process_router.statement_router, prefix="/api/v1")
    app.include_router(process_router.classify_router, prefix="/api/v1")
    app.include_router(learn.router, prefix="/api/v1")
    app.include_router(sync_router.router, prefix="/api/v1")
    app.include_router(sync_router.push_router, prefix="/api/v1")
    app.include_router(sync_router.snapshot_router, prefix="/api/v1")
    app.include_router(inbox.router, prefix="/api/v1")
    if settings.shortcut_enabled:
        app.include_router(inbox.shortcut_router, prefix="/api/v1")
    return app


def app_factory() -> FastAPI:
    """uvicorn --factory entry point."""
    return create_app()
