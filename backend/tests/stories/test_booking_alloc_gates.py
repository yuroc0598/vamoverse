from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def test_admit_after_a_price_appears_books_them_due(api: httpx.AsyncClient) -> None:
    teacher, coach = await help.coach("Coach Alex")
    await help.pay_methods(api, coach)
    maya = await world.player("Maya Method")
    sam = await world.player("Sam Method")
    made = await world.lesson(teacher, kind="group", title="Clinic", capacity=1, audience="all", priceCents=0, methods=[], startDate=world.in_days(4))
    offering_id = made["offering"]["id"]
    session = await help.session_id(offering_id)
    await help.book(api, maya, session, method="cash")
    heavy = await api.post("/v1/bookings", headers=await on_the_phone(sam), json={"sessionId": session, "method": "cash"})
    assert heavy.json()["booking"]["status"] == "waitlisted", heavy.text[:300]
    priced = await api.patch(f"/v1/coach/offerings/{offering_id}", headers=coach, json={"priceCents": 3000, "methods": ["cash"]})
    assert priced.status_code == 200, priced.text[:300]
    done = await api.post(f"/v1/coach/bookings/{heavy.json()['booking']['id']}/admit", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert done.status_code == 200, done.text[:300]
    assert done.json()["message"] == "Sam is in. Sam Method was told."
    [row] = await _db.db.query("SELECT status, payment_status AS pay, price_cents AS cents FROM bookings WHERE id = $1", [heavy.json()["booking"]["id"]])
    assert (row["status"], row["pay"], row["cents"]) == ("confirmed", "due", 3000)


async def test_admit_into_a_cancelled_session_is_refused(api: httpx.AsyncClient) -> None:
    teacher, coach = await help.coach("Coach Alex")
    await help.pay_methods(api, coach)
    maya = await world.player("Maya Admit")
    sam = await world.player("Sam Admit")
    made = await world.lesson(teacher, kind="group", title="Clinic", capacity=1, audience="all", priceCents=0, methods=[], startDate=world.in_days(4))
    session = await help.session_id(made["offering"]["id"])
    await help.book(api, maya, session, method="cash")
    heavy = await api.post("/v1/bookings", headers=await on_the_phone(sam), json={"sessionId": session, "method": "cash"})
    assert heavy.json()["booking"]["status"] == "waitlisted", heavy.text[:300]
    await _db.db.query("UPDATE sessions SET status = 'cancelled' WHERE id = $1", [session])
    refused = await api.post(f"/v1/coach/bookings/{heavy.json()['booking']['id']}/admit", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert refused.status_code == 409, refused.text[:300]
    assert "cancelled" in refused.json()["error"]["message"]


async def test_letting_go_a_confirmed_booking_is_refused(api: httpx.AsyncClient) -> None:
    teacher, coach = await help.coach("Coach Alex")
    await help.pay_methods(api, coach)
    maya = await world.player("Maya LetGo")
    made = await world.lesson(teacher, kind="private", title="Solo", capacity=1, audience="all", priceCents=9000, methods=["cash"], startDate=world.in_days(4))
    session = await help.session_id(made["offering"]["id"])
    booking_id = (await help.book(api, maya, session, method="cash"))["bookings"][0]["id"]
    refused = await api.post(f"/v1/bookings/{booking_id}/release-checkout", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={})
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (409, "not_held")
    _ = _db
