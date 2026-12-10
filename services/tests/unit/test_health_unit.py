import httpx

from arthashastra.api.app import create_app
from arthashastra.config import Settings


async def test_health_db_down() -> None:
    settings = Settings(
        database_url="postgresql+psycopg://x:y@127.0.0.1:1/none",
        db_connect_timeout_s=1,
        _secrets_dir=None,  # type: ignore[call-arg]
    )
    app = create_app(settings)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://t"
    ) as client:
        r = await client.get("/api/v1/health")
    assert r.status_code == 503
    assert r.json() == {"status": "degraded", "db": "down", "queue": None}


async def test_problem_json_404() -> None:
    app = create_app(Settings(database_url="postgresql+psycopg://x:y@127.0.0.1:1/none"))
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://t"
    ) as client:
        r = await client.get("/api/v1/nope")
    assert r.status_code == 404
    assert r.headers["content-type"].startswith("application/problem+json")
    body = r.json()
    assert body["status"] == 404 and body["title"] and body["type"] == "about:blank"


async def test_health_queue_failure(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    from sqlalchemy.ext.asyncio import AsyncEngine

    from arthashastra.api import health as health_mod

    class _Conn:
        async def __aenter__(self) -> "_Conn":
            return self

        async def __aexit__(self, *a: object) -> None:
            return None

        async def execute(self, *_: object) -> None:
            return None

    monkeypatch.setattr(AsyncEngine, "connect", lambda self: _Conn())

    async def boom(_: object) -> None:
        raise RuntimeError("no permission")

    monkeypatch.setattr(health_mod, "queue_stats", boom)
    app = create_app(Settings(database_url="postgresql+psycopg://x:y@127.0.0.1:1/none"))
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://t"
    ) as client:
        r = await client.get("/api/v1/health")
    assert r.status_code == 503
    assert r.json() == {"status": "degraded", "db": "up", "queue": None}
