"""F1: own accounts and payment IDs (AC1.1, AC1.2) through the API."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from typing import Any

import httpx
import psycopg
import pytest
from hypothesis import HealthCheck, given
from hypothesis import settings as hyp_settings
from hypothesis import strategies as st

from arthashastra.config import Settings
from arthashastra.security.crypto import Keys, decrypt

from .conftest import AppUser, Clock, UserFactory, bearer, login

pytestmark = pytest.mark.integration

ACCOUNTS = "/api/v1/accounts"
PAYMENT_IDS = "/api/v1/payment-ids"
SyncApi = tuple[Any, dict[str, str], tuple[str, str]]


@pytest.fixture
async def auth(client: httpx.AsyncClient, user: AppUser, clock: Clock) -> dict[str, str]:
    return bearer(await login(client, user, clock))


async def _account(client: httpx.AsyncClient, auth: dict[str, str], **kw: Any) -> dict[str, Any]:
    body = {"kind": "bank", "institution": "HDFC", "last4": "1234", **kw}
    r = await client.post(ACCOUNTS, json=body, headers=auth)
    assert r.status_code == 201, r.text
    out: dict[str, Any] = r.json()
    return out


def _data_key(conn: psycopg.Connection[Any], keys: Keys, user_id: uuid.UUID) -> bytes:
    row = conn.execute(
        "SELECT wrapped_data_key, key_version FROM users WHERE id = %s", (user_id,)
    ).fetchone()
    assert row is not None
    return keys.unwrap(row[0], version=row[1], user_id=user_id)


async def test_accounts_encrypted(
    client: httpx.AsyncClient, auth: dict[str, str], user: AppUser, settings: Settings
) -> None:
    """AC1.1: HDFC 1234 and name@okhdfc are stored encrypted with HMAC and shown masked."""
    account = await _account(client, auth, display_name="Ramesh salary")
    assert account["last4_masked"] == "xx1234"
    assert account["display_name"] == "Ramesh salary"
    assert "last4" not in account

    r = await client.post(
        PAYMENT_IDS,
        json={"kind": "upi", "value": "name@okhdfc", "account_id": account["id"]},
        headers=auth,
    )
    assert r.status_code == 201, r.text
    assert r.json()["value_masked"] == "n***@okhdfc"
    assert "name@okhdfc" not in r.text

    keys = Keys.from_settings(settings)
    with psycopg.connect(settings.conninfo) as conn:
        dk = _data_key(conn, keys, user.id)
        a = conn.execute(
            "SELECT last4_enc, last4_hmac, display_name_enc, user_id, a::text FROM accounts a "
            "WHERE id = %s",
            (account["id"],),
        ).fetchone()
        p = conn.execute(
            "SELECT value_enc, value_hmac, user_id, p::text FROM payment_ids p WHERE id = %s",
            (r.json()["id"],),
        ).fetchone()
    assert a is not None and p is not None
    assert a[3] == user.id and p[2] == user.id
    assert decrypt(dk, a[0], column="accounts.last4_enc") == "1234"
    assert decrypt(dk, a[2], column="accounts.display_name_enc") == "Ramesh salary"
    assert decrypt(dk, p[0], column="payment_ids.value_enc") == "name@okhdfc"
    assert a[1] == keys.search_key("1234", purpose="accounts.last4")
    assert p[1] == keys.search_key("NAME@OKHDFC", purpose="payment_ids.value")
    assert b"1234" not in a[0] and "Ramesh" not in a[4] and "okhdfc" not in p[3]

    # lists return the same masked forms
    listed = (await client.get(ACCOUNTS, headers=auth)).json()
    assert [x["last4_masked"] for x in listed["items"]] == ["xx1234"]
    listed = (await client.get(PAYMENT_IDS, headers=auth)).json()
    assert [x["value_masked"] for x in listed["items"]] == ["n***@okhdfc"]


async def test_reject_full_account_number(
    client: httpx.AsyncClient, auth: dict[str, str], user: AppUser, settings: Settings
) -> None:
    """AC1.2 on the real endpoints, including the D5 and D6 cases. Nothing is echoed."""
    account = await _account(client, auth)
    full = "50100123456789"
    cases: list[tuple[str, str, dict[str, Any]]] = [
        ("POST", ACCOUNTS, {"kind": "bank", "institution": "HDFC", "last4": full}),
        ("POST", ACCOUNTS, {"kind": "bank", "institution": f"HDFC {full}", "last4": "6789"}),
        (
            "POST",
            ACCOUNTS,
            {"kind": "bank", "institution": "HDFC", "last4": "6789", "display_name": full},
        ),
        ("POST", ACCOUNTS, {"kind": "bank", "institution": "H", "account_number": full}),
        ("POST", PAYMENT_IDS, {"kind": "card", "value": full}),
        ("POST", PAYMENT_IDS, {"kind": "upi", "value": f"{full}@HDFC0000001.ifsc.npci"}),
        ("POST", PAYMENT_IDS, {"kind": "upi", "value": f"{full}@hdfcbank"}),
        ("POST", PAYMENT_IDS, {"kind": "wallet", "value": full}),
        ("PATCH", f"{ACCOUNTS}/{account['id']}", {"last4": full}),
        ("PATCH", f"{ACCOUNTS}/{account['id']}", {"display_name": f"main {full}"}),
        ("PATCH", f"{ACCOUNTS}/{account['id']}", {"institution": full}),
    ]
    for method, url, body in cases:
        r = await client.request(method, url, json=body, headers=auth)
        assert r.status_code == 422, (method, url, body, r.text)
        assert r.headers["content-type"].startswith("application/problem+json")
        assert full not in r.text and "6789" not in r.text, r.text

    # a stored value cannot be patched into a full number either
    r = await client.post(PAYMENT_IDS, json={"kind": "card", "value": "4321"}, headers=auth)
    r = await client.patch(f"{PAYMENT_IDS}/{r.json()['id']}", json={"value": full}, headers=auth)
    assert r.status_code == 422 and full not in r.text

    with psycopg.connect(settings.conninfo) as conn:
        count = conn.execute(
            "SELECT (SELECT count(*) FROM accounts WHERE user_id = %(u)s), "
            "(SELECT count(*) FROM payment_ids WHERE user_id = %(u)s)",
            {"u": user.id},
        ).fetchone()
    assert count == (1, 1)


async def test_duplicates_give_409(client: httpx.AsyncClient, auth: dict[str, str]) -> None:
    await _account(client, auth)
    r = await client.post(
        ACCOUNTS, json={"kind": "bank", "institution": " hdfc ", "last4": "1234"}, headers=auth
    )
    assert r.status_code == 409, r.text
    assert r.headers["content-type"].startswith("application/problem+json")
    assert "1234" not in r.text
    other = await _account(client, auth, last4="9999")
    r = await client.patch(f"{ACCOUNTS}/{other['id']}", json={"last4": "1234"}, headers=auth)
    assert r.status_code == 409
    # a wallet without a number is unique too
    await _account(client, auth, kind="wallet", institution="Paytm", last4=None)
    r = await client.post(ACCOUNTS, json={"kind": "wallet", "institution": "paytm"}, headers=auth)
    assert r.status_code == 409

    r = await client.post(PAYMENT_IDS, json={"kind": "upi", "value": "me@ybl"}, headers=auth)
    assert r.status_code == 201
    r = await client.post(PAYMENT_IDS, json={"kind": "upi", "value": "ME@YBL"}, headers=auth)
    assert r.status_code == 409 and "ybl" not in r.text.lower()
    r = await client.post(PAYMENT_IDS, json={"kind": "upi", "value": "you@ybl"}, headers=auth)
    r = await client.patch(
        f"{PAYMENT_IDS}/{r.json()['id']}", json={"value": "me@ybl"}, headers=auth
    )
    assert r.status_code == 409


async def test_other_users_rows_give_404(
    client: httpx.AsyncClient,
    auth: dict[str, str],
    make_user: UserFactory,
    clock: Clock,
) -> None:
    account = await _account(client, auth)
    pid = (
        await client.post(PAYMENT_IDS, json={"kind": "upi", "value": "a@ybl"}, headers=auth)
    ).json()

    other = bearer(await login(client, await make_user(), clock))
    r = await client.patch(f"{ACCOUNTS}/{account['id']}", json={"is_own": False}, headers=other)
    assert r.status_code == 404
    r = await client.patch(f"{PAYMENT_IDS}/{pid['id']}", json={"value": "b@ybl"}, headers=other)
    assert r.status_code == 404
    r = await client.post(
        PAYMENT_IDS,
        json={"kind": "upi", "value": "x@ybl", "account_id": account["id"]},
        headers=other,
    )
    assert r.status_code == 404
    mine = await client.post(PAYMENT_IDS, json={"kind": "upi", "value": "c@ybl"}, headers=other)
    r = await client.patch(
        f"{PAYMENT_IDS}/{mine.json()['id']}", json={"account_id": account["id"]}, headers=other
    )
    assert r.status_code == 404
    assert (await client.get(ACCOUNTS, headers=other)).json()["items"] == []
    r = await client.patch(f"{ACCOUNTS}/{uuid.uuid4()}", json={}, headers=auth)
    assert r.status_code == 404


async def test_patch_and_audit(
    client: httpx.AsyncClient, auth: dict[str, str], user: AppUser, settings: Settings
) -> None:
    account = await _account(client, auth, display_name="Old")
    url = f"{ACCOUNTS}/{account['id']}"
    r = await client.patch(
        url, json={"display_name": None, "is_own": False, "last4": "5678"}, headers=auth
    )
    assert r.status_code == 200, r.text
    assert r.json()["display_name"] is None and r.json()["is_own"] is False
    assert r.json()["last4_masked"] == "xx5678"
    r = await client.patch(url, json={"display_name": "New", "institution": "ICICI"}, headers=auth)
    assert r.json()["display_name"] == "New" and r.json()["institution"] == "ICICI"
    # required fields cannot be cleared, kind cannot change
    for body in ({"last4": None}, {"institution": None}, {"is_own": None}, {"kind": "card"}):
        assert (await client.patch(url, json=body, headers=auth)).status_code == 422, body
    # an empty patch changes nothing and writes no audit entry
    assert (await client.patch(url, json={}, headers=auth)).status_code == 200

    pid = (
        await client.post(PAYMENT_IDS, json={"kind": "upi", "value": "a@ybl"}, headers=auth)
    ).json()
    r = await client.patch(
        f"{PAYMENT_IDS}/{pid['id']}",
        json={"account_id": account["id"], "value": "b@ybl"},
        headers=auth,
    )
    assert r.status_code == 200, r.text
    assert r.json()["account_id"] == account["id"] and r.json()["value_masked"] == "b***@ybl"
    r = await client.patch(f"{PAYMENT_IDS}/{pid['id']}", json={"account_id": None}, headers=auth)
    assert r.json()["account_id"] is None

    with psycopg.connect(settings.conninfo) as conn:
        rows = conn.execute(
            "SELECT action, detail::text FROM audit_log WHERE user_id = %s "
            "AND entity IN ('accounts', 'payment_ids') ORDER BY created_at, id",
            (user.id,),
        ).fetchall()
    assert [a for a, _ in rows] == [
        "account.created",
        "account.updated",
        "account.updated",
        "payment_id.created",
        "payment_id.updated",
        "payment_id.updated",
    ]
    joined = " ".join(d for _, d in rows)
    for secret in ("5678", "1234", "New", "Old", "ybl"):
        assert secret not in joined


async def test_list_is_paged(client: httpx.AsyncClient, auth: dict[str, str]) -> None:
    for n in range(5):
        await _account(client, auth, last4=f"000{n}")
    seen: list[str] = []
    cursor: str | None = None
    for _ in range(4):
        params = {"limit": "2"} | ({"cursor": cursor} if cursor else {})
        page = (await client.get(ACCOUNTS, params=params, headers=auth)).json()
        seen += [a["last4_masked"] for a in page["items"]]
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert seen == [f"xx000{n}" for n in range(5)]
    for limit in ("0", "201"):
        r = await client.get(ACCOUNTS, params={"limit": limit}, headers=auth)
        assert r.status_code == 422


_JSON = st.recursive(
    st.none() | st.booleans() | st.integers() | st.text(max_size=80),
    lambda c: st.lists(c, max_size=3) | st.dictionaries(st.text(max_size=8), c, max_size=3),
    max_leaves=6,
)
_FIELDS = ["kind", "institution", "last4", "display_name", "is_own", "value", "account_id"]
_BODY = st.dictionaries(st.sampled_from(_FIELDS), _JSON, max_size=5) | st.fixed_dictionaries(
    {
        "kind": st.sampled_from(["bank", "wallet", "upi", "card"]),
        "institution": st.text(max_size=70),
        "value": st.text(max_size=110),
    }
)


@hyp_settings(
    max_examples=60,
    deadline=None,
    suppress_health_check=[HealthCheck.function_scoped_fixture],
)
@given(body=_BODY)
def test_fuzzed_bodies_never_500(sync_api: SyncApi, body: Any) -> None:
    call, auth, rows = sync_api
    for method, url in (("POST", ACCOUNTS), ("POST", PAYMENT_IDS), *(("PATCH", u) for u in rows)):
        r = call(method, url, json=body, headers=auth)
        assert r.status_code < 500, (method, url, body, r.text)


@pytest.fixture
def sync_api(settings: Settings, auth: dict[str, str]) -> Iterator[SyncApi]:
    """Hypothesis drives sync tests only, so requests go through Starlette's TestClient.

    The context manager keeps one event loop for all requests, which the database pool needs.
    """
    from starlette.testclient import TestClient

    from arthashastra.api.app import create_app

    account = {"kind": "bank", "institution": "HDFC", "last4": "1234"}
    with TestClient(create_app(settings), base_url="https://testserver") as tc:
        a = tc.post(ACCOUNTS, json=account, headers=auth).json()
        p = tc.post(PAYMENT_IDS, json={"kind": "upi", "value": "a@ybl"}, headers=auth).json()
        yield tc.request, auth, (f"{ACCOUNTS}/{a['id']}", f"{PAYMENT_IDS}/{p['id']}")


async def test_responses_are_not_cached(client: httpx.AsyncClient, auth: dict[str, str]) -> None:
    account = {"kind": "bank", "institution": "HDFC", "last4": "1234"}
    upi = {"kind": "upi", "value": "a@ybl"}
    for url, body, change in (
        (ACCOUNTS, account, {"is_own": False}),
        (PAYMENT_IDS, upi, {"value": "b@ybl"}),
    ):
        made = await client.post(url, json=body, headers=auth)
        listed = await client.get(url, headers=auth)
        changed = await client.patch(f"{url}/{made.json()['id']}", json=change, headers=auth)
        for r in (made, listed, changed):
            assert r.is_success and r.headers["cache-control"] == "no-store", r.request


async def test_duplicate_without_last4_says_how_to_tell_them_apart(
    client: httpx.AsyncClient, auth: dict[str, str]
) -> None:
    body = {"kind": "demat", "institution": "Zerodha"}
    assert (await client.post(ACCOUNTS, json=body, headers=auth)).status_code == 201
    r = await client.post(ACCOUNTS, json=body, headers=auth)
    assert r.status_code == 409 and "Add the last 4 digits" in r.json()["detail"]
    r = await client.post(ACCOUNTS, json=body | {"last4": "9876"}, headers=auth)
    assert r.status_code == 201
    r = await client.post(ACCOUNTS, json=body | {"last4": "9876"}, headers=auth)
    assert r.status_code == 409 and "last 4" not in r.json()["detail"]
