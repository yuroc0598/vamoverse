from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def test_children_paid_together_are_always_named_in_the_same_order(api: httpx.AsyncClient) -> None:
    teacher, dave = await world.coach(), await world.player("Dave Kim")
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera'")
    kids = [(await world.junior(dave, name, world.current_year() - 11))["id"] for name in ("Noah Kim", "Leo Kim")]
    lesson = await world.lesson(teacher, capacity=6, priceCents=4000, methods=["venmo"], audience="juniors")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    phone, coach = await on_the_phone(dave), await on_the_phone(teacher)
    wish = {"sessionId": session["id"], "playerIds": kids, "method": "venmo"}
    made = await api.post("/v1/bookings", headers={**phone, "Idempotency-Key": uuid4().hex}, json=wish)
    assert made.status_code == 201, made.text[:300]
    order = made.json()["order"]["id"]
    sent = await api.post(f"/v1/orders/{order}/mark-sent", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    for kid in (*kids, kids[0]):
        cards = (await api.get("/v1/todo", headers=coach)).text
        assert "Noah and Leo’s Clinic" in cards
        await db.db.query("UPDATE bookings SET updated_at = now() WHERE player_id = $1", [kid])
