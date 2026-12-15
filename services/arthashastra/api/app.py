"""FastAPI app factory."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from arthashastra.api import health
from arthashastra.api.errors import install_error_handlers
from arthashastra.api.routers import accounts, auth, devices, ingest, me, transactions, uploads
from arthashastra.config import Settings, get_settings
from arthashastra.db.session import make_engine, make_session_factory
from arthashastra.logging import configure_logging
from arthashastra.security.crypto import Keys
from arthashastra.security.ratelimit import limiter

# Environments where a missing key must stop the process instead of disabling sign-in.
_STRICT_ENVIRONMENTS = {"prod", "production", "staging"}


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    configure_logging()
    engine = make_engine(settings)
    keys = Keys.try_from_settings(settings)
    strict = settings.environment.lower() in _STRICT_ENVIRONMENTS
    if keys is None and strict:
        Keys.from_settings(settings)  # raises KeyConfigError naming the missing key

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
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
    app.include_router(accounts.accounts, prefix="/api/v1")
    app.include_router(accounts.payment_ids, prefix="/api/v1")
    app.include_router(ingest.router, prefix="/api/v1")
    app.include_router(uploads.router, prefix="/api/v1")
    app.include_router(transactions.transactions, prefix="/api/v1")
    app.include_router(transactions.review, prefix="/api/v1")
    app.include_router(transactions.rules, prefix="/api/v1")
    return app


def app_factory() -> FastAPI:
    """uvicorn --factory entry point."""
    return create_app()
