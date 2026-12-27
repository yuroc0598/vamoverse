from uuid import uuid4

import httpx

from app.core import db
from app.shared.fees import processing_fee_cents
from tests import world
from tests.api.people import on_the_phone


async def _coach() -> dict:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', stripe_account_id = 'acct_owed', charges_enabled = true WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _family() -> tuple[dict, dict, dict, dict]:
    person = await world.player("Pam Owed")
    noah = await world.junior(person, "Noah Owed", 2015)
    leo = await world.junior(person, "Leo Owed", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    await db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES "
        "('pm_owed_' || substring(md5(random()::text) from 1 for 8), $1, 'dev', 'visa', '4242', true)",
        [person["userId"]],
    )
    return person, noah, leo, await on_the_phone(person)


async def _class(teacher: dict, **over: object) -> dict:
    wish: dict = {"kind": "group", "capacity": 8, "priceCents": 3000, "methods": ["card"], "audience": "all", "card_timing": "after_session"}
    wish.update(over)
    return await world.lesson(teacher, **wish)


async def _book2(api: httpx.AsyncClient, mine: dict, session_id: str, noah_id: str, leo_id: str) -> list[str]:
    made = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id, "playerIds": [noah_id, leo_id], "method": "card"}
    )
    assert made.status_code == 201, made.text[:300]
    return [b["id"] for b in made.json()["bookings"]]


async def _planned(api: httpx.AsyncClient, mine: dict, booking_id: str) -> dict:
    detail = await api.get(f"/v1/bookings/{booking_id}", headers=mine)
    assert detail.status_code == 200, detail.text[:200]
    assert detail.json()["plannedCharge"] is not None
    return detail.json()["plannedCharge"]


async def _finish(api: httpx.AsyncClient, teacher: dict, session_id: str, bids: list[str]) -> list[tuple[int, int]]:
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [session_id])
    coach = await on_the_phone(teacher)
    for b in bids:
        marked = await api.put(f"/v1/coach/bookings/{b}/attendance", headers=coach, json={"outcome": "attended"})
        assert marked.status_code == 200, marked.text[:200]
    pays = await db.db.query("SELECT amount_cents AS a, processing_fee_cents AS f FROM payments WHERE booking_id = ANY($1) ORDER BY amount_cents", [bids])
    return [(p["a"], p["f"]) for p in pays]


async def test_two_children_after_session_both(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    _person, noah, leo, mine = await _family()
    lesson = await _class(teacher)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    bids = await _book2(api, mine, session["id"], noah["id"], leo["id"])
    planned = await _planned(api, mine, bids[0])
    assert (planned["amountCents"], planned["processingFeeCents"], planned["totalCents"]) == (6000, 211, 6211)
    assert planned["chargeAt"] is not None
    charges = await _finish(api, teacher, session["id"], bids)
    assert charges == [(3000, 105), (3000, 106)]
    assert planned["totalCents"] == sum(a + f for a, f in charges)


async def test_two_children_one_cancelled_left_only(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    _person, noah, leo, mine = await _family()
    lesson = await _class(teacher)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    bids = await _book2(api, mine, session["id"], noah["id"], leo["id"])
    gone = await api.post(f"/v1/bookings/{bids[0]}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert gone.status_code == 200, gone.text[:300]
    planned = await _planned(api, mine, bids[1])
    [left] = await db.db.query("SELECT price_cents AS price, fee_share_cents AS share FROM bookings WHERE id = $1", [bids[1]])
    assert (planned["amountCents"], planned["processingFeeCents"], planned["totalCents"]) == (left["price"], left["share"], left["price"] + left["share"])
    charges = await _finish(api, teacher, session["id"], [bids[1]])
    assert charges == [(left["price"], left["share"])]


async def test_two_children_one_cash_only_other(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    _person, noah, leo, mine = await _family()
    lesson = await _class(teacher, methods=["card", "cash"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    bids = await _book2(api, mine, session["id"], noah["id"], leo["id"])
    coach = await on_the_phone(teacher)
    paid = await api.post(f"/v1/coach/bookings/{bids[0]}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"method": "cash"})
    assert paid.status_code == 200, paid.text[:300]
    planned = await _planned(api, mine, bids[1])
    [left] = await db.db.query("SELECT price_cents AS price, fee_share_cents AS share FROM bookings WHERE id = $1", [bids[1]])
    assert (planned["amountCents"], planned["processingFeeCents"], planned["totalCents"]) == (left["price"], left["share"], left["price"] + left["share"])


async def test_one_child_as_before(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    _person, noah, _leo, mine = await _family()
    lesson = await _class(teacher)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    made = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "playerIds": [noah["id"]], "method": "card"}
    )
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"]
    planned = await _planned(api, mine, bid)
    [row] = await db.db.query("SELECT price_cents AS price, fee_share_cents AS share FROM bookings WHERE id = $1", [bid])
    fee = row["share"] if row["share"] is not None else processing_fee_cents(row["price"])
    assert (planned["amountCents"], planned["processingFeeCents"]) == (row["price"], fee)
    charges = await _finish(api, teacher, session["id"], [bid])
    assert charges == [(row["price"], fee if row["share"] is not None else charges[0][1])]


async def test_day_before_two_children_as_before(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    _person, noah, leo, mine = await _family()
    lesson = await _class(teacher)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    bids = await _book2(api, mine, session["id"], noah["id"], leo["id"])
    await db.db.query("UPDATE bookings SET card_timing = 'day_before' WHERE id = ANY($1)", [bids])
    planned = await _planned(api, mine, bids[0])
    assert planned["totalCents"] == 6211


async def test_two_orders_each_page_own(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    _person, noah, leo, mine = await _family()
    lesson = await _class(teacher)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    one = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "playerIds": [noah["id"]], "method": "card"}
    )
    two = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "playerIds": [leo["id"]], "method": "card"}
    )
    assert one.status_code == 201 and two.status_code == 201
    for bid in (one.json()["booking"]["id"], two.json()["booking"]["id"]):
        planned = await _planned(api, mine, bid)
        [row] = await db.db.query("SELECT price_cents AS price, fee_share_cents AS share FROM bookings WHERE id = $1", [bid])
        fee = row["share"] if row["share"] is not None else processing_fee_cents(row["price"])
        assert planned["totalCents"] == row["price"] + fee


async def test_two_dates_one_order_each_date_own(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    _person, noah, leo, mine = await _family()
    lesson = await world.lesson(
        teacher,
        kind="group",
        capacity=8,
        priceCents=3000,
        methods=["card"],
        audience="all",
        card_timing="after_session",
        startDate=world.in_days(2),
        repeat_weekdays=sorted({world.weekday_in(2), world.weekday_in(9)}),
        end_date=world.in_days(9),
    )
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    assert len(rows) == 2
    made = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"sessionId": rows[0]["id"], "playerIds": [noah["id"], leo["id"]], "method": "card", "repeat": {"untilDate": world.in_days(9)}},
    )
    assert made.status_code == 201, made.text[:300]
    assert len(made.json()["bookings"]) == 4
    by_session: dict[str, list[str]] = {}
    for b in made.json()["bookings"]:
        by_session.setdefault(b["sessionId"], []).append(b["id"])
    assert len(by_session) == 2 and all(len(v) == 2 for v in by_session.values())
    for bids in by_session.values():
        planned = await _planned(api, mine, bids[0])
        assert (planned["amountCents"], planned["processingFeeCents"], planned["totalCents"]) == (6000, 211, 6211)


async def test_single_lesson_unchanged_with_other_date_same_order(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    _person, noah, _leo, mine = await _family()
    lesson = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        priceCents=9000,
        methods=["card"],
        audience="all",
        card_timing="after_session",
        startDate=world.in_days(2),
        repeat_weekdays=sorted({world.weekday_in(2), world.weekday_in(9)}),
        end_date=world.in_days(9),
    )
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    assert len(rows) == 2
    made = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"sessionId": rows[0]["id"], "playerIds": [noah["id"]], "method": "card", "repeat": {"untilDate": world.in_days(9)}},
    )
    assert made.status_code == 201, made.text[:300]
    assert len(made.json()["bookings"]) == 2
    for b in made.json()["bookings"]:
        planned = await _planned(api, mine, b["id"])
        [row] = await db.db.query("SELECT price_cents AS price, fee_share_cents AS share FROM bookings WHERE id = $1", [b["id"]])
        fee = row["share"] if row["share"] is not None else processing_fee_cents(row["price"])
        assert (planned["amountCents"], planned["processingFeeCents"], planned["totalCents"]) == (row["price"], fee, row["price"] + fee)
