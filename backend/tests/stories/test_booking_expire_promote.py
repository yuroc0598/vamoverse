from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.bookings.service.allocation_holds import expire_holds
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help
from tests.stories.money import notes


async def _card_coach(api: httpx.AsyncClient) -> tuple[dict, dict]:
    teacher, coach = await help.coach("Coach Alex")
    await help.pay_methods(api, coach)
    await help.connect_card(api, teacher)
    return teacher, coach


async def test_expired_order_hold_takes_its_siblings(api: httpx.AsyncClient) -> None:
    teacher, _coach = await _card_coach(api)
    dave = await world.player("Dave Kim")
    kids = await help.kids(dave, ("Noah Kim", "Leo Kim"), "green_ball")
    mine = await on_the_phone(dave)
    made = await world.lesson(teacher, kind="group", title="Clinic", capacity=6, audience="all", priceCents=4000, methods=["card"], startDate=world.in_days(4))
    session = await help.session_id(made["offering"]["id"])
    placed = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"sessionId": session, "playerIds": [kids[0]["id"], kids[1]["id"]], "method": "card"},
    )
    assert placed.status_code == 201, placed.text[:300]
    assert placed.json()["order"] is not None
    ids = [b["id"] for b in placed.json()["bookings"]]
    assert [b["status"] for b in placed.json()["bookings"]] == ["held", "held"]
    await _db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1", [ids[0]])
    assert await expire_holds(_db.db) >= 1
    assert await _db.db.query("SELECT status FROM bookings WHERE id = ANY($1) ORDER BY created_at", [ids]) == [{"status": "expired"}, {"status": "expired"}]
    assert await _db.db.query("SELECT status FROM payments WHERE booking_id = ANY($1)", [ids]) != []


async def test_expired_invite_tells_the_coach(api: httpx.AsyncClient) -> None:
    teacher, coach = await _card_coach(api)
    dave = await world.player("Dave Kim")
    await help.make_client(api, teacher, dave)
    made = await world.lesson(teacher, kind="private", title="Solo", capacity=1, audience="all", priceCents=0, methods=[], startDate=world.in_days(4))
    session = await help.session_id(made["offering"]["id"])
    invited = await api.post(f"/v1/coach/sessions/{session}/invites", headers=coach, json={"playerId": await help.player_id(dave["userId"])})
    assert invited.status_code == 201, invited.text[:300]
    booking_id = invited.json()["bookingId"]
    await _db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [booking_id])
    assert await expire_holds(_db.db) >= 1
    [row] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert row["status"] == "expired"
    [note] = await notes(teacher["userId"], "booking.unconfirmed")
    assert "Dave Kim" in note["body"]


async def test_expire_on_a_started_session_promotes_nobody(api: httpx.AsyncClient) -> None:
    teacher, _coach = await _card_coach(api)
    sam = await world.player("Sam Full")
    dan = await world.player("Dan Wait")
    made = await world.lesson(teacher, kind="group", title="Clinic", capacity=1, audience="all", priceCents=3000, methods=["card"], startDate=world.in_days(4))
    session = await help.session_id(made["offering"]["id"])
    held = await api.post("/v1/bookings", headers=await on_the_phone(sam), json={"sessionId": session, "method": "card"})
    assert held.json()["booking"]["status"] == "held", held.text[:300]
    heavy = await api.post("/v1/bookings", headers=await on_the_phone(dan), json={"sessionId": session, "method": "card"})
    assert heavy.json()["bookings"][0]["status"] == "waitlisted", heavy.text[:300]
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '30 minutes', ends_at = now() + interval '30 minutes' WHERE id = $1", [session])
    await _db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1", [held.json()["booking"]["id"]])
    assert await expire_holds(_db.db) >= 1
    rows = await _db.db.query("SELECT status FROM bookings WHERE session_id = $1 ORDER BY created_at", [session])
    assert [r["status"] for r in rows] == ["expired", "waitlisted"]
    assert await notes(dan["userId"], "waitlist.offered") == []
