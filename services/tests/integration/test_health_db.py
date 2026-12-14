import httpx
import pytest

from arthashastra.api.app import create_app
from arthashastra.config import Settings

pytestmark = pytest.mark.integration


async def test_health_ok(pg_url: str) -> None:
    app = create_app(Settings(database_url=pg_url))
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://t"
    ) as client:
        r = await client.get("/api/v1/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok" and body["db"] == "up"
    assert body["queue"] == {"depth": 0, "oldest_pending_age_s": 0, "stale": False, "failed": 0}
