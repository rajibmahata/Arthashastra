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
