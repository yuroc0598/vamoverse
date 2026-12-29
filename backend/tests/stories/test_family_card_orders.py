import httpx

from app.core import db as _db
from app.domains.payments.service.orders import fee_shares
from app.shared.fees import processing_fee_cents
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money, people
from tests.stories.conftest import keyed


def test_fee_shares_split_down_leftover_last() -> None:
    assert fee_shares([4000, 4000]) == [135, 135]
    assert sum(fee_shares([4000, 4000])) == processing_fee_cents(8000)
    odd = fee_shares([3333, 5000, 1667])
    assert sum(odd) == processing_fee_cents(10000)
    assert odd[0] == (processing_fee_cents(10000) * 3333) // 10000


async def _card_world(api: httpx.AsyncClient, methods: list[str], price_cents: int = 4000, capacity: int = 4) -> tuple[dict, dict, dict, str, list[dict]]:
    teacher, coach_headers = await people.coach()
    await people.connect_card(api, teacher)
    await people.pay_methods(api, coach_headers)
    offering = await world.lesson(
        teacher,
        title="Junior Clinic",
        kind="group",
        capacity=capacity,
        priceCents=price_cents,
        methods=methods,
        audience="juniors",
        cardTiming="at_booking" if "card" in methods else None,
    )
    session = (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [offering["offering"]["id"]]))[0]
    parent = await world.player("Dave Kim")
    juniors = await people.kids(parent, ("Mia Kim", "Leo Kim"), tier="green_ball")
    return teacher, parent, coach_headers, session["id"], juniors


async def _book_pair(api: httpx.AsyncClient, parent: dict, session: str, method: str, key: str) -> dict:
    kids = await _db.db.query("SELECT id FROM players WHERE guardian_user_id = $1 ORDER BY created_at, id", [parent["userId"]])
    made = await api.post(
        "/v1/bookings",
        headers={**keyed(await on_the_phone(parent)), "Idempotency-Key": key},
        json={"sessionId": session, "playerIds": [k["id"] for k in kids], "method": method},
    )
    assert made.status_code == 201, made.text[:300]
    return made.json()


async def test_two_kid_card_order_pays_and_refunds_one(api: httpx.AsyncClient) -> None:
    _teacher, parent, _coach, session, juniors = await _card_world(api, ["card"])
    quoted = await api.post(
        "/v1/quotes", headers=keyed(await on_the_phone(parent)), json={"sessionId": session, "playerIds": [j["id"] for j in juniors], "method": "card"}
    )
    assert quoted.status_code == 200, quoted.text[:300]
    assert quoted.json()["totalCents"] == 8000 + processing_fee_cents(8000)
    booked = await _book_pair(api, parent, session, "card", "req-card-1-py")
    assert booked["order"]["totalCents"] == 8000 + processing_fee_cents(8000)
    assert [b["status"] for b in booked["bookings"]] == ["held", "held"]
    payments = await _db.db.query(
        "SELECT amount_cents AS a, processing_fee_cents AS f, checkout_lead_id AS lead FROM payments WHERE order_id = $1 ORDER BY created_at, id",
        [booked["order"]["id"]],
    )
    assert [(p["a"], p["f"]) for p in payments] == [(4000, 135), (4000, 135)]
    assert len({p["lead"] for p in payments}) == 1
    again = await api.post(
        "/v1/bookings",
        headers={**keyed(await on_the_phone(parent)), "Idempotency-Key": "req-card-1-py"},
        json={
            "sessionId": session,
            "playerIds": [
                p["id"] for p in await _db.db.query("SELECT id FROM players WHERE guardian_user_id = $1 ORDER BY created_at, id", [parent["userId"]])
            ],
            "method": "card",
        },
    )
    assert again.json()["checkoutUrl"] == booked["checkoutUrl"]
    await people.pay_checkout(api, booked["checkoutUrl"])
    states = await _db.db.query("SELECT status, payment_status AS p FROM bookings WHERE order_id = $1", [booked["order"]["id"]])
    assert [(s["status"], s["p"]) for s in states] == [("confirmed", "paid"), ("confirmed", "paid")]
    intents = await _db.db.query("SELECT DISTINCT payment_intent_id AS i FROM payments WHERE order_id = $1", [booked["order"]["id"]])
    assert len(intents) == 1
    cancelled = await api.post(f"/v1/bookings/{booked['bookings'][1]['id']}/cancel", headers=keyed(await on_the_phone(parent)), json={})
    assert cancelled.status_code == 200, cancelled.text[:200]
    refunds = await _db.db.query(
        "SELECT refund_requested_cents AS r, fee_refund_requested_cents AS f FROM payments WHERE booking_id = $1", [booked["bookings"][1]["id"]]
    )
    assert [(r["r"], r["f"]) for r in refunds] == [(4000, 135)]
    first_refunds = await _db.db.query("SELECT refund_requested_cents AS r FROM payments WHERE booking_id = $1", [booked["bookings"][0]["id"]])
    assert [r["r"] for r in first_refunds] == [0]


async def test_booking_is_all_or_nothing(api: httpx.AsyncClient) -> None:
    _teacher, parent, _coach, session, _juniors = await _card_world(api, ["cash"], capacity=1)
    [mia, leo] = await _db.db.query("SELECT id FROM players WHERE guardian_user_id = $1 ORDER BY created_at, id", [parent["userId"]])
    full = await api.post(
        "/v1/bookings",
        headers={**keyed(await on_the_phone(parent)), "Idempotency-Key": "req-full-1-py"},
        json={"sessionId": session, "playerIds": [mia["id"], leo["id"]], "method": "cash"},
    )
    assert full.status_code != 201
    assert await _db.db.query("SELECT 1 AS one FROM bookings WHERE session_id = $1", [session]) == []
    assert await _db.db.query("SELECT 1 AS one FROM orders") == []


async def test_cancel_before_paid_reopens_one_checkout(api: httpx.AsyncClient) -> None:
    _teacher, parent, _coach, session, _juniors = await _card_world(api, ["card"])
    booked = await _book_pair(api, parent, session, "card", "req-drop-1-py")
    [leo_bid] = [b["id"] for b in booked["bookings"] if b["playerName"].startswith("Leo")]
    [mia_bid] = [b["id"] for b in booked["bookings"] if b["id"] != leo_bid]
    left = await api.post(f"/v1/bookings/{leo_bid}/cancel", headers=keyed(await on_the_phone(parent)), json={})
    assert left.status_code == 200, left.text[:200]
    assert await _db.db.query("SELECT 1 AS one FROM payments WHERE order_id = $1 AND status = 'pending'", [booked["order"]["id"]]) == []
    [fee] = await _db.db.query("SELECT fee_share_cents AS fee FROM bookings WHERE id = $1", [mia_bid])
    assert fee["fee"] == processing_fee_cents(4000)
    fresh = await api.post(f"/v1/bookings/{mia_bid}/checkout", headers=keyed(await on_the_phone(parent)), json={})
    assert fresh.status_code == 200, fresh.text[:200]
    assert fresh.json()["checkoutUrl"] != booked["checkoutUrl"]
    pending = await _db.db.query(
        "SELECT booking_id AS b, amount_cents AS a, processing_fee_cents AS f FROM payments WHERE order_id = $1 AND status = 'pending'", [booked["order"]["id"]]
    )
    assert [(p["b"], p["a"], p["f"]) for p in pending] == [(mia_bid, 4000, processing_fee_cents(4000))]
    await people.pay_checkout(api, fresh.json()["checkoutUrl"])
    states = await _db.db.query("SELECT id, status, payment_status AS p FROM bookings WHERE order_id = $1 ORDER BY order_position", [booked["order"]["id"]])
    assert [(s["id"], s["status"], s["p"]) for s in states] == [(mia_bid, "confirmed", "paid"), (leo_bid, "cancelled", "none")]


async def test_late_old_checkout_releases_after_cancel(api: httpx.AsyncClient) -> None:
    _teacher, parent, _coach, session, _juniors = await _card_world(api, ["card"])
    booked = await _book_pair(api, parent, session, "card", "req-drop-2-py")
    [leo_bid] = [b["id"] for b in booked["bookings"] if b["playerName"].startswith("Leo")]
    left = await api.post(f"/v1/bookings/{leo_bid}/cancel", headers=keyed(await on_the_phone(parent)), json={})
    assert left.status_code == 200, left.text[:200]
    await people.pay_checkout(api, booked["checkoutUrl"])
    states = await _db.db.query("SELECT status, payment_status AS ps FROM bookings WHERE order_id = $1 ORDER BY order_position", [booked["order"]["id"]])
    assert [(s["status"], s["ps"]) for s in states] == [("held", "due"), ("cancelled", "none")]
    pays = await _db.db.query("SELECT status, refunded_cents AS c FROM payments WHERE order_id = $1 ORDER BY created_at", [booked["order"]["id"]])
    assert [(p["status"], p["c"]) for p in pays] == [("canceled", 0), ("canceled", 0)]
    assert await money.notes(parent["userId"], "booking.refunded") == []


async def test_venmo_order_answers_once(api: httpx.AsyncClient) -> None:
    teacher, parent, coach_headers, session, _juniors = await _card_world(api, ["venmo"])
    booked = await _book_pair(api, parent, session, "venmo", "req-venmo-1-py")
    assert booked["checkoutUrl"] is None
    order_id = booked["order"]["id"]
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=keyed(await on_the_phone(parent)), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    [note] = await money.notes(teacher["userId"], "payment.sent")
    assert "Mia and Leo" in note["title"] and "$80" in note["title"]
    summary = (await api.get("/v1/coach/money/summary", headers=keyed(coach_headers))).json()
    assert len(summary["claims"]["rows"]) == 1
    assert summary["claims"]["rows"][0]["orderId"] == order_id
    marked = await api.post(f"/v1/orders/{order_id}/mark-paid", headers=keyed(coach_headers), json={"method": "venmo"})
    assert marked.status_code == 200, marked.text[:200]
    states = await _db.db.query("SELECT payment_status AS p FROM bookings WHERE order_id = $1", [order_id])
    assert [s["p"] for s in states] == ["paid_external", "paid_external"]


async def test_failed_card_quotes_fee_on_failed_part(api: httpx.AsyncClient) -> None:
    _teacher, parent, _coach, session, _juniors = await _card_world(api, ["card"])
    booked = await _book_pair(api, parent, session, "card", "req-one-failed-py")
    await people.pay_checkout(api, booked["checkoutUrl"])
    await _db.db.query("UPDATE bookings SET payment_status = 'due', pay_method = 'cash', card_timing = NULL WHERE id = $1", [booked["bookings"][0]["id"]])
    await _db.db.query("UPDATE bookings SET payment_status = 'failed' WHERE id = $1", [booked["bookings"][1]["id"]])
    due = (await api.get("/v1/payments/to-pay", headers=keyed(await on_the_phone(parent)))).json()
    [item] = [i for i in due["items"] if i.get("orderId") == booked["order"]["id"]]
    assert item["amountCents"] == 8000 + processing_fee_cents(4000)
