import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def test_family_order_bigger_than_the_room_is_refused(api: httpx.AsyncClient) -> None:
    teacher, _coach = await people.coach()
    await people.pay_methods(api, _coach)
    dave = await world.player("Dave Kim")
    kids = await people.kids(dave, ("Noah Kim", "Leo Kim"), "green_ball")
    mine = await on_the_phone(dave)
    made = await world.lesson(
        teacher,
        kind="group",
        startTime="13:00",
        audience="all",
        capacity=2,
        priceCents=4000,
        methods=["cash"],
        startDate=world.in_days(4),
    )
    session = await people.session_id(made["offering"]["id"])
    players = [await people.player_id(dave["userId"]), kids[0]["id"], kids[1]["id"]]
    denied = await api.post("/v1/bookings", headers=mine, json={"sessionId": session, "playerIds": players, "method": "cash"})
    assert denied.status_code == 409, denied.text[:300]
    assert denied.json()["error"]["details"]["reason"] == "not_enough_spots"
    assert await _db.db.query("SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status = 'confirmed'", [session]) == [{"n": 0}]
