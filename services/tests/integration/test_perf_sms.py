"""Performance: a full batch of 500 SMS through /process/sms (docs/08: 500 SMS in under 60 s)."""

from __future__ import annotations

import time

import httpx
import pytest

from .conftest import AppUser, Clock, bearer, login
from .test_process_sms import API, _fixtures, _messages

pytestmark = pytest.mark.integration
BUDGET_SECONDS = 60


async def test_500_sms_batch_under_a_minute(
    client: httpx.AsyncClient, user: AppUser, clock: Clock
) -> None:
    headers = bearer(await login(client, user, clock))
    base = _messages(_fixtures())
    batch = [base[i % len(base)] for i in range(500)]
    started = time.perf_counter()
    r = await client.post(f"{API}/process/sms", json={"messages": batch}, headers=headers)
    elapsed = time.perf_counter() - started
    assert r.status_code == 200
    assert len(r.json()["results"]) == 500
    print(f"500 SMS: {elapsed:.2f} s")
    assert elapsed < BUDGET_SECONDS
