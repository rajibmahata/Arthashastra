"""Classification, review, user rules, validation (AC7.2 to AC7.5, AC8.1, plan M6)."""

from __future__ import annotations

import json
import uuid
from typing import Any

import httpx
import pytest

from arthashastra.agents import classify as classify_agent
from arthashastra.agents.runtime import keys, session_scope
from arthashastra.classify import llm
from arthashastra.config import Settings
from arthashastra.db.models import Transaction, User
from arthashastra.db.seed import apply_seeds

from .conftest import AppUser, Clock, bearer
from .ingesting import Phone, register
from .queueing import Queue, queue
from .test_parse_dedup import add_account, send, sms

__all__ = ["queue"]
pytestmark = pytest.mark.integration

API = "/api/v1"


@pytest.fixture(autouse=True)
def seeded(settings: Settings) -> None:
    apply_seeds(settings)


@pytest.fixture
async def phone(client: httpx.AsyncClient, user: AppUser, clock: Clock) -> Phone:
    return await register(client, user, clock)


def debit(vpa: str, *, amount: int = 250, seconds: int = 0, balance: int | None = None) -> Any:
    ref = 600000000000 + seconds
    text = f"Rs.{amount}.00 debited from A/c XX1234 to VPA {vpa} (UPI Ref No {ref})."
    if balance is not None:
        text += f" Avl Bal Rs.{balance}.00"
    return sms(text, seconds=seconds)


def labels(queue: Queue, user_id: uuid.UUID) -> list[tuple[Any, ...]]:
    """(counterparty text is encrypted: order by time) flow, category key, rule, source, status."""
    return queue.sql(
        "SELECT t.flow_type, c.key, t.rule_id, t.label_source, t.status FROM transactions t "
        "LEFT JOIN categories c ON c.id = t.category_id WHERE t.user_id = %s "
        "ORDER BY t.occurred_at, t.id",
        user_id,
    )


async def test_directory_label_has_provenance_and_audit(
    client: httpx.AsyncClient, phone: Phone, queue: Queue
) -> None:
    await add_account(client, phone)
    await send(client, phone, queue, debit("swiggy@ybl"))
    assert labels(queue, phone.user.id) == [
        ("spending", "spending.food_and_dining", "dir.swiggy", "directory", "auto")
    ]
    conf = queue.one("SELECT confidence FROM transactions WHERE user_id = %s", phone.user.id)
    assert float(conf) == 0.9
    rows = queue.sql(
        "SELECT actor, detail FROM audit_log WHERE action = 'transaction.labelled' "
        "AND user_id = %s",
        phone.user.id,
    )
    assert rows[0][0] == "agent:classify" and rows[0][1]["rule_id"] == "dir.swiggy"


async def test_llm_disabled_unknown_payee_goes_to_review(
    client: httpx.AsyncClient,
    phone: Phone,
    queue: Queue,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """AC7.4: with LLM_ENABLED false nothing is sent and the item waits for the owner."""

    def never(*_: Any, **__: Any) -> None:
        raise AssertionError("the LLM client was created")

    monkeypatch.setattr(llm.OpenAiClient, "__init__", never)
    await add_account(client, phone)
    await send(
        client,
        phone,
        queue,
        debit("zzqx@ybl", amount=900),
        debit("mmqq@ybl", amount=5000, seconds=60),
    )
    assert labels(queue, phone.user.id) == [(None, None, None, None, "needs_review")] * 2
    r = await client.get(f"{API}/review-queue", headers=bearer(phone.access))
    assert r.status_code == 200
    items = r.json()["items"]
    assert [i["amount_paise"] for i in items] == [500_000, 90_000]  # the largest first
    assert all(i["category"] is None and i["status"] == "needs_review" for i in items)
    assert items[0]["counterparty"] == "m***@ybl" or "@ybl" in items[0]["counterparty"]


async def test_llm_enabled_sends_masked_text_and_logs_usage(
    client: httpx.AsyncClient, phone: Phone, queue: Queue, monkeypatch: pytest.MonkeyPatch
) -> None:
    """AC7.5: with a fake client, what leaves holds no UPI ID; the label is capped and logged."""
    sent: list[str] = []

    class Fake:
        async def complete(self, *, system: str, user: str, schema: dict[str, object]) -> llm.Reply:
            sent.append(user)
            return llm.Reply(json.dumps({"category": "spending.shopping", "confidence": 1}), 40, 8)

    monkeypatch.setattr(classify_agent, "_llm_client", lambda: Fake())
    await add_account(client, phone)
    await send(client, phone, queue, debit("quirkyshop@ybl"))
    assert labels(queue, phone.user.id) == [
        ("spending", "spending.shopping", "llm.gpt-5-nano", "llm", "auto")
    ]
    assert "quirkyshop" not in sent[0] and "@ybl" not in sent[0]
    assert queue.sql(
        "SELECT purpose, input_tokens, output_tokens FROM llm_usage WHERE user_id = %s",
        phone.user.id,
    ) == [("classify", 40, 8)]
    assert (
        float(queue.one("SELECT confidence FROM transactions WHERE user_id = %s", phone.user.id))
        == 0.85
    )


async def test_user_rule_reapply(client: httpx.AsyncClient, phone: Phone, queue: Queue) -> None:
    """AC7.2: one correction with create_rule relabels the past and labels the future."""
    await add_account(client, phone)
    await send(
        client, phone, queue,
        *[debit("corner@ybl", seconds=n * 60) for n in range(3)],
        debit("other@ybl", seconds=400),
    )  # fmt: skip
    first = (await client.get(f"{API}/review-queue", headers=bearer(phone.access))).json()["items"]
    assert len(first) == 4
    target = next(
        i for i in first if "@ybl" in i["counterparty"] and i["counterparty"].startswith("c")
    )
    r = await client.patch(
        f"{API}/transactions/{target['id']}",
        json={"category": "spending.groceries", "create_rule": True},
        headers=bearer(phone.access),
    )
    assert r.status_code == 200, r.text
    assert r.json()["relabelled"] == 2  # the other two of the same payee
    assert r.json()["transaction"]["label_source"] == "user"
    states = labels(queue, phone.user.id)
    assert sum(1 for s in states if s[2] == "user.manual") == 1
    assert sum(1 for s in states if s[1] == "spending.groceries") == 3
    assert (
        sum(
            1
            for s in states
            if s[2] not in (None, "user.manual") and s[2].startswith("user.") and s[4] == "auto"
        )
        == 2
    )
    assert [s for s in states if s[1] is None] == [(None, None, None, None, "needs_review")]

    await send(client, phone, queue, debit("corner@ybl", seconds=900))  # the future
    after = labels(queue, phone.user.id)
    assert sum(1 for s in after if s[1] == "spending.groceries" and s[3] == "user") == 4
    assert queue.one("SELECT hits FROM rules WHERE user_id = %s", phone.user.id) >= 2
    assert queue.sql("SELECT 1 FROM audit_log WHERE action = 'rule.applied'")


async def test_a_label_of_the_user_is_never_overwritten(
    client: httpx.AsyncClient, phone: Phone, queue: Queue
) -> None:
    await add_account(client, phone)
    await send(client, phone, queue, debit("swiggy@ybl"))
    txn = queue.one("SELECT id FROM transactions WHERE user_id = %s", phone.user.id)
    r = await client.patch(
        f"{API}/transactions/{txn}",
        json={"category": "spending.travel"},
        headers=bearer(phone.access),
    )
    assert r.status_code == 200 and r.json()["transaction"]["rule_id"] == "user.manual"
    async with session_scope() as db:
        user = await db.get_one(User, phone.user.id)
        ctx = await classify_agent.service.load_context(db, keys(), user)
        row = await db.get_one(Transaction, txn)
        assert not await classify_agent.label_one(db, ctx, row)
    assert labels(queue, phone.user.id) == [
        ("spending", "spending.travel", "user.manual", "user", "confirmed")
    ]


async def test_no_double_counting(client: httpx.AsyncClient, phone: Phone, queue: Queue) -> None:
    """AC7.3: a transfer to an own UPI ID is an own move, not spending."""
    await add_account(client, phone)
    r = await client.post(
        f"{API}/payment-ids",
        json={"kind": "upi", "value": "me@okhdfc"},
        headers=bearer(phone.access),
    )
    assert r.status_code == 201, r.text
    await send(
        client, phone, queue,
        debit("me@okhdfc", amount=5000), debit("swiggy@ybl", amount=300, seconds=60),
    )  # fmt: skip
    own = queue.sql(
        "SELECT flow_type, rule_id FROM transactions WHERE amount_paise = 500000 AND user_id = %s",
        phone.user.id,
    )
    assert own == [("own_move", "sys.own.upi_transfer")]
    spent = queue.one(
        "SELECT sum(amount_paise) FROM transactions WHERE flow_type = 'spending' AND user_id = %s",
        phone.user.id,
    )
    assert spent == 30000


async def test_balance_gap(client: httpx.AsyncClient, phone: Phone, queue: Queue) -> None:
    """AC8.1: a transaction missing from a run of balances raises a gap alert."""
    await add_account(client, phone)
    await send(
        client, phone, queue,
        debit("a1@ybl", amount=100, seconds=0, balance=900),
        debit("a2@ybl", amount=100, seconds=3600, balance=800),
        debit("a4@ybl", amount=100, seconds=10800, balance=600),  # the one at 700 is missing
    )  # fmt: skip
    gaps = queue.sql("SELECT ref_table, payload FROM alerts WHERE kind = 'balance_gap'")
    assert len(gaps) == 1 and gaps[0][0] == "accounts"
    assert gaps[0][1]["gap_paise"] == -10000
    await send(client, phone, queue, debit("a5@ybl", amount=100, seconds=14400, balance=500))
    assert queue.one("SELECT count(*) FROM alerts WHERE kind = 'balance_gap'") == 1  # no repeat


async def test_manual_entry_and_listing(
    client: httpx.AsyncClient, phone: Phone, queue: Queue
) -> None:
    h = bearer(phone.access)
    body = {
        "occurred_at": "2026-12-03T10:00:00+05:30",
        "amount_paise": 12_000,
        "direction": "debit",
        "counterparty": "Corner Shop",
        "category": "spending.groceries",
        "notes": "cash",
    }
    r = await client.post(f"{API}/transactions", json=body, headers=h)
    assert r.status_code == 201, r.text
    assert (r.json()["status"], r.json()["rule_id"], r.json()["notes"]) == (
        "confirmed", "user.manual", "cash",
    )  # fmt: skip
    listed = await client.get(
        f"{API}/transactions", params={"month": "2026-12", "flow": "spending"}, headers=h
    )
    assert [t["counterparty"] for t in listed.json()["items"]] == ["Corner Shop"]
    found = await client.get(f"{API}/transactions", params={"q": "Corner Shop"}, headers=h)
    assert len(found.json()["items"]) == 1
    none = await client.get(f"{API}/transactions", params={"month": "2026-11"}, headers=h)
    assert none.json()["items"] == []
    stored = queue.sql(
        "SELECT notes_enc, rule_id FROM transactions WHERE user_id = %s", phone.user.id
    )
    assert b"cash" not in bytes(stored[0][0])
    for bad in (
        {**body, "category": "spending"},  # a flow type, not a category
        {**body, "category": "nope.nothing"},
        {**body, "amount_paise": 0},
        {**body, "counterparty": "acct 123456789"},
        {**body, "occurred_at": "2026-12-03T10:00:00"},  # no time zone
        {**body, "extra": 1},
    ):
        assert (await client.post(f"{API}/transactions", json=bad, headers=h)).status_code == 422


async def test_listing_pages(client: httpx.AsyncClient, phone: Phone) -> None:
    h = bearer(phone.access)
    for n in range(5):
        r = await client.post(
            f"{API}/transactions",
            json={
                "occurred_at": f"2026-12-0{n + 1}T10:00:00+05:30",
                "amount_paise": 100 + n,
                "direction": "debit",
                "category": "spending.cash",
            },
            headers=h,
        )
        assert r.status_code == 201
    seen: list[str] = []
    cursor: str | None = None
    while True:
        page = (
            await client.get(
                f"{API}/transactions",
                params={"limit": 2, **({"cursor": cursor} if cursor else {})},
                headers=h,
            )
        ).json()
        seen += [t["id"] for t in page["items"]]
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert len(seen) == len(set(seen)) == 5


async def test_rules_endpoints(client: httpx.AsyncClient, phone: Phone, queue: Queue) -> None:
    h = bearer(phone.access)
    for n in range(3):
        await client.post(
            f"{API}/transactions",
            json={
                "occurred_at": f"2026-12-0{n + 1}T10:00:00+05:30",
                "amount_paise": 5000 * (n + 1),
                "direction": "debit",
                "counterparty": "Tea Stall",
                "category": "spending.other",
            },
            headers=h,
        )
    conditions = {"all": [{"op": "amount_between", "value": [5000, 10000]}]}
    prev = await client.post(
        f"{API}/rules/preview",
        json={"conditions": conditions, "category": "spending.cash"},
        headers=h,
    )
    assert prev.status_code == 200 and prev.json()["matches"] == 2
    # confirmed labels of the user are not touched by a new rule
    made = await client.post(
        f"{API}/rules", json={"conditions": conditions, "category": "spending.cash"}, headers=h
    )
    assert made.status_code == 201 and made.json()["relabelled"] == 0
    rule_id = made.json()["rule"]["id"]
    assert (await client.post(f"{API}/rules/{rule_id}/preview", headers=h)).json()["matches"] == 2
    assert len((await client.get(f"{API}/rules", headers=h)).json()["items"]) == 1
    changed = await client.patch(f"{API}/rules/{rule_id}", json={"active": False}, headers=h)
    assert changed.json()["active"] is False
    for bad in (
        {"all": [{"op": "regex", "field": "text", "value": "(a+)+$"}]},
        {"all": []},
        {"op": "eq", "field": "own_payment_id_kind", "value": "card"},
    ):
        r = await client.post(
            f"{API}/rules", json={"conditions": bad, "category": "spending.cash"}, headers=h
        )
        assert r.status_code == 422, bad
    assert (await client.delete(f"{API}/rules/{rule_id}", headers=h)).status_code == 204
    assert (await client.delete(f"{API}/rules/{rule_id}", headers=h)).status_code == 404


async def test_other_users_data_is_not_reachable(
    client: httpx.AsyncClient, phone: Phone, make_user: Any, clock: Clock
) -> None:
    h = bearer(phone.access)
    r = await client.post(
        f"{API}/transactions",
        json={
            "occurred_at": "2026-12-03T10:00:00+05:30",
            "amount_paise": 100,
            "direction": "debit",
            "category": "spending.cash",
        },
        headers=h,
    )
    mine = r.json()["id"]
    stranger = await make_user()
    from .conftest import login

    other = bearer(await login(client, stranger, clock))
    assert (
        await client.patch(f"{API}/transactions/{mine}", json={"notes": "x"}, headers=other)
    ).status_code == 404
    assert (await client.get(f"{API}/transactions", headers=other)).json()["items"] == []
    assert (await client.get(f"{API}/review-queue", headers=other)).json()["items"] == []
    assert (
        await client.patch(
            f"{API}/transactions/{mine}",
            json={"category": "spending.cash", "create_rule": True},
            headers=other,
        )
    ).status_code == 404


async def test_retrain_needs_enough_new_labels(
    client: httpx.AsyncClient, phone: Phone, queue: Queue
) -> None:
    h = bearer(phone.access)
    for n in range(24):
        shop, category = (
            ("Tasty Bites", "spending.food_and_dining")
            if n % 2
            else ("Fresh Mart", "spending.groceries")
        )
        r = await client.post(
            f"{API}/transactions",
            json={
                "occurred_at": f"2026-11-{n + 1:02d}T10:00:00+05:30",
                "amount_paise": 20_000,
                "direction": "debit",
                "counterparty": f"{shop} {n}",
                "category": category,
            },
            headers=h,
        )
        assert r.status_code == 201, r.text
    async with session_scope() as db:
        user = await db.get_one(User, phone.user.id)
        assert await classify_agent.retrain_user(db, user) is True
    async with session_scope() as db:
        user = await db.get_one(User, phone.user.id)
        assert await classify_agent.retrain_user(db, user) is False  # nothing new
    ((version, labels_, blob),) = queue.sql(
        "SELECT version, labels, blob_enc FROM ml_models WHERE user_id = %s", phone.user.id
    )
    assert (version, labels_) == (1, 24) and b"sklearn" not in bytes(blob)
