import asyncio

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def _coach() -> dict:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    return teacher


async def _lesson(teacher: dict, kind: str = "group", **over) -> str:
    body = {"kind": kind, "capacity": 1 if kind in ("private", "hitting") else 4, "priceCents": 4000, "methods": ["venmo"], "acceptsCredits": True}
    body.update(over)
    group = await world.lesson(teacher, **body)
    return await people.session_id(group["offering"]["id"])


async def _pack(teacher: dict, holder_id: str, kinds: list[str], duration: int | None, credits: int = 1, **over) -> str:
    [pkg] = await _db.db.query(
        """INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes)
           VALUES ('pkg_' || gen_random_uuid(), $1, 'Pack', $2, 4000, $3, $4) RETURNING id""",
        [teacher["providerId"], credits, kinds, duration],
    )
    status = over.get("status", "active")
    [buy] = await _db.db.query(
        """INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, duration_minutes, credits_used, status, expires_at)
           VALUES ('pkp_' || gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id""",
        [pkg["id"], teacher["providerId"], holder_id, kinds, credits, duration, over.get("used", 0), status, over.get("expires_at")],
    )
    return buy["id"]


async def _balance(api: httpx.AsyncClient, holder: dict, session_id: str) -> int:
    view = await api.get(f"/v1/sessions/{session_id}", headers=await on_the_phone(holder))
    assert view.status_code == 200, view.text[:200]
    return view.json()["credits"]


async def _book(api: httpx.AsyncClient, holder: dict, session_id: str) -> httpx.Response:
    person = await on_the_phone(holder)
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [holder["userId"]])
    return await api.post("/v1/bookings", headers=person, json={"sessionId": session_id, "playerIds": [player["id"]], "useCredit": True})


async def _used(purchase_id: str) -> int:
    [row] = await _db.db.query("SELECT credits_used FROM package_purchases WHERE id = $1", [purchase_id])
    return row["credits_used"]


async def test_credit_spends_once_and_retry_returns_same_booking(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    holder = await world.player("Maya Chen")
    purchase = await _pack(teacher, holder["userId"], ["group"], None)
    session_id = await _lesson(teacher)
    assert await _balance(api, holder, session_id) == 1
    first = await _book(api, holder, session_id)
    assert first.status_code == 201, first.text[:300]
    assert first.json()["booking"]["paymentStatus"] == "credit"
    assert first.json()["booking"]["packagePurchaseId"] == purchase
    assert first.json().get("checkoutUrl") is None
    again = await _book(api, holder, session_id)
    assert again.json()["booking"]["id"] == first.json()["booking"]["id"]
    assert await _balance(api, holder, session_id) == 0
    assert await _used(purchase) == 1
    assert (await _db.db.query("SELECT count(*)::int AS n FROM payments"))[0]["n"] == 0


async def test_expiry_scope_and_earliest_first(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    other_coach = await _coach()
    holder = await world.player("Maya Chen")
    stranger = await world.player("Dave Kim")
    target = await _lesson(teacher)
    other_target = await _lesson(other_coach)
    await _pack(teacher, holder["userId"], ["group"], None, expires_at="2000-01-01")
    await _pack(teacher, holder["userId"], ["group"], None, status="pending")
    await _pack(teacher, holder["userId"], ["group"], None, status="refunded")
    await _pack(teacher, holder["userId"], ["group"], None, status="canceled")
    await _pack(teacher, holder["userId"], ["group"], None, used=1)
    assert await _balance(api, holder, target) == 0
    assert (await _book(api, holder, target)).status_code != 201
    soon = await _pack(teacher, holder["userId"], ["group"], None, credits=1, expires_at="2030-01-01")
    open_pack = await _pack(teacher, holder["userId"], ["group"], None, credits=2)
    assert await _balance(api, stranger, target) == 0
    assert await _balance(api, holder, other_target) == 0
    assert (await _book(api, stranger, target)).status_code != 201
    assert await _balance(api, holder, target) == 3
    booked = await _book(api, holder, target)
    assert booked.json()["booking"]["packagePurchaseId"] == soon
    assert await _balance(api, holder, target) == 2
    assert await _used(open_pack) == 0


async def test_credit_guards_no_credit_free_full_method(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    holder = await world.player("Maya Chen")
    purchase = await _pack(teacher, holder["userId"], ["group"], None)
    declined = await _lesson(teacher, acceptsCredits=False)
    free = await _lesson(teacher)
    await _db.db.query("UPDATE sessions SET price_cents = 0 WHERE id = $1", [free])
    await _lesson(teacher)
    await _lesson(teacher, capacity=1)
    assert await _balance(api, holder, declined) == 0
    assert await _balance(api, holder, free) == 0
    assert (await _book(api, holder, declined)).status_code != 201
    assert await _used(purchase) == 0


async def test_racing_last_credit_spends_once(api: httpx.AsyncClient) -> None:

    teacher = await _coach()
    holder = await world.player("Maya Chen")
    purchase = await _pack(teacher, holder["userId"], ["group"], None)
    first = await _lesson(teacher)
    second = await _lesson(teacher)
    [one, two] = await asyncio.gather(_book(api, holder, first), _book(api, holder, second))
    assert {one.status_code, two.status_code} == {201, 409}
    refused = two if two.status_code == 409 else one
    assert refused.json()["error"]["details"]["reason"] == "prepaid_unavailable"
    assert await _used(purchase) == 1
    won = one if one.status_code == 201 else two
    [state] = await _db.db.query("SELECT payment_status FROM bookings WHERE id = $1", [won.json()["booking"]["id"]])
    assert state["payment_status"] == "credit"
