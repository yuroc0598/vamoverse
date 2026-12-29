from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help
from tests.stories.money import notes


async def _card_session(api: httpx.AsyncClient, capacity: int, **changes) -> tuple[dict, dict, str]:
    teacher, coach = await help.coach("Coach Alex")
    await help.pay_methods(api, coach)
    await help.connect_card(api, teacher)
    made = await world.lesson(
        teacher,
        kind="group",
        title="Clinic",
        capacity=capacity,
        audience="all",
        priceCents=3000,
        methods=["cash", "card"],
        startDate=world.in_days(4),
        **changes,
    )
    return teacher, coach, await help.session_id(made["offering"]["id"])


async def test_promote_tells_two_spots_and_who_still_waits(api: httpx.AsyncClient) -> None:
    _teacher, coach, session = await _card_session(api, 1)
    [offering] = await _db.db.query("SELECT offering_id FROM sessions WHERE id = $1", [session])
    sam = await world.player("Sam Full")
    await help.book(api, sam, session, method="cash")
    dave = await world.player("Dave Kim")
    kids = await help.kids(dave, ("Noah Kim", "Leo Kim"), "green_ball")
    mine = await on_the_phone(dave)
    players = [await help.player_id(dave["userId"]), kids[0]["id"], kids[1]["id"]]
    for pid in players:
        placed = await api.post("/v1/bookings", headers=mine, json={"sessionId": session, "playerIds": [pid], "method": "card"})
        assert placed.json()["bookings"][0]["status"] == "waitlisted", placed.text[:300]
    bigger = await api.patch(f"/v1/coach/offerings/{offering['offering_id']}", headers=coach, json={"capacity": 3})
    assert bigger.status_code == 200, bigger.text[:300]
    rows = await _db.db.query("SELECT status FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2 ORDER BY created_at", [session, dave["userId"]])
    assert [r["status"] for r in rows] == ["offered", "offered", "waitlisted"]
    [note] = await notes(dave["userId"], "waitlist.offered")
    assert "Take them by" in note["body"] and "still on the waitlist" in note["body"]


async def test_promote_skips_a_waitlister_who_no_longer_fits(api: httpx.AsyncClient) -> None:
    _teacher, _coach, session = await _card_session(api, 1, discipline="mens_doubles")
    sam = await world.player("Sam Full")
    await _db.db.query("UPDATE players SET gender = 'male' WHERE user_id = $1", [sam["userId"]])
    await help.book(api, sam, session, method="cash")
    dan = await world.player("Dan Wait")
    eli = await world.player("Eli Wait")
    for person in (dan, eli):
        await _db.db.query("UPDATE players SET gender = 'male' WHERE user_id = $1", [person["userId"]])
        placed = await api.post("/v1/bookings", headers=await on_the_phone(person), json={"sessionId": session, "method": "card"})
        assert placed.json()["bookings"][0]["status"] == "waitlisted", placed.text[:300]
    [dan_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [dan["userId"]])
    await _db.db.query("UPDATE players SET gender = 'female' WHERE id = $1", [dan_player["id"]])
    [booking] = await _db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2", [session, sam["userId"]])
    gone = await api.post(f"/v1/bookings/{booking['id']}/cancel", headers={**(await on_the_phone(sam)), "Idempotency-Key": uuid4().hex}, json={})
    assert gone.status_code == 200, gone.text[:300]
    rows = await _db.db.query(
        "SELECT b.status, p.display_name AS name FROM bookings b JOIN players p ON p.id = b.player_id"
        " WHERE b.session_id = $1 AND b.booked_by_user_id <> $2 ORDER BY b.created_at",
        [session, sam["userId"]],
    )
    assert [(r["status"], r["name"]) for r in rows] == [("waitlisted", "Dan Wait"), ("offered", "Eli Wait")]
