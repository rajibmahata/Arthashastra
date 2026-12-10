"""AC1.2: full account numbers (more than 4 digits) are rejected, and the value is not echoed.

The accounts endpoint arrives with its table in M2; it must use the shared Last4 type tested here.
"""

from __future__ import annotations

import httpx
import pytest
from fastapi import FastAPI
from hypothesis import given
from hypothesis import strategies as st
from pydantic import BaseModel, ValidationError

from arthashastra.api.errors import install_error_handlers
from arthashastra.api.schemas.common import Last4


class _Account(BaseModel):
    last4: Last4


def _app() -> FastAPI:
    app = FastAPI()
    install_error_handlers(app)

    @app.post("/accounts")
    async def create(body: _Account) -> dict[str, str]:
        return {"last4": body.last4}

    return app


@given(st.text(alphabet="0123456789", min_size=4, max_size=4))
def test_exactly_four_digits_accepted(v: str) -> None:
    assert _Account(last4=v).last4 == v


@given(
    st.one_of(
        st.text(alphabet="0123456789", min_size=5, max_size=20),
        st.text(alphabet="0123456789", max_size=3),
        st.text(min_size=1, max_size=10).filter(
            lambda s: not (len(s) == 4 and s.isascii() and s.isdigit())
        ),
    )
)
def test_anything_else_rejected(v: str) -> None:
    with pytest.raises(ValidationError):
        _Account(last4=v)


def test_non_string_rejected() -> None:
    with pytest.raises(ValidationError):
        _Account.model_validate({"last4": 1234})
    with pytest.raises(ValidationError):
        _Account(last4="١٢٣٤")  # Arabic-Indic digits are not accepted


async def test_reject_full_account_number() -> None:
    full = "123456789012"
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=_app()), base_url="http://t"
    ) as client:
        r = await client.post("/accounts", json={"last4": full})
        ok = await client.post("/accounts", json={"last4": "1234"})
    assert r.status_code == 422
    assert r.headers["content-type"].startswith("application/problem+json")
    assert full not in r.text and "9012" not in r.text
    assert r.json()["errors"][0]["loc"] == ["body", "last4"]
    assert ok.status_code == 200 and ok.json() == {"last4": "1234"}
