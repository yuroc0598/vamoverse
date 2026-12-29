import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone


async def test_remind_allowed_before_the_window(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified', cancel_window_hours = 72 WHERE id = $1", [teacher["providerId"]])
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-rivera' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["venmo"], audience="all", startDate=world.in_days(5))
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    coach = await on_the_phone(teacher)
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Kid One", 2015)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    made = await api.post("/v1/bookings", headers=await on_the_phone(parent), json={"sessionId": session["id"], "playerIds": [junior["id"]], "method": "venmo"})
    assert made.status_code == 201, made.text[:200]
    bid = made.json()["booking"]["id"]
    early = await api.post("/v1/coach/money/reminders", headers=coach, json={"bookingId": bid})
    assert early.status_code == 200, early.text[:200]
    assert early.json()["remindedAt"] and early.json()["nextAllowedAt"] is None
    await _db.db.query("UPDATE sessions SET starts_at = now() + interval '23 hours', ends_at = now() + interval '24 hours' WHERE id = $1", [session["id"]])
    sent = await api.post("/v1/coach/money/reminders", headers=coach, json={"bookingId": bid})
    assert sent.status_code == 409, sent.text[:200]
    assert sent.json()["error"]["details"]["reason"] == "already_reminded"
