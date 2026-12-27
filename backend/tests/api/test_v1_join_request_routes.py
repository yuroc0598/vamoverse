import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_todo_moves import _new, _verified_coach
from tests.api.test_v1_todo_step1 import _requested_booking


async def _status(booking_id: str) -> str:
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    return row["status"]


async def test_family_reads_a_request_and_takes_it_back(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    coach = await on_the_phone(teacher)
    ken = await world.player("Ken Watanabe")
    phone = await on_the_phone(ken)
    stranger = await on_the_phone(await world.player("Maya Chen"))
    request_id = await _requested_booking(api, teacher, ken)
    mine, theirs = f"/v1/bookings/{request_id}/join-request", f"/v1/coach/join-requests/{request_id}"
    seen = await api.get(mine, headers=phone)
    assert seen.status_code == 200, seen.text[:300]
    assert (seen.json()["requestId"], seen.json()["state"]) == (request_id, "open")
    shown = await api.get(theirs, headers=coach)
    assert shown.status_code == 200, shown.text[:300]
    assert (shown.json()["requestId"], shown.json()["allowed"]) == (request_id, ["accept", "add_to_waitlist", "decline"])
    assert (await api.get(mine, headers=stranger)).status_code in (403, 404)
    back = await api.post(f"/v1/bookings/{request_id}/take-back", headers=_new(phone), json={"version": seen.json()["version"]})
    assert back.status_code == 200, back.text[:300]
    assert back.json()["state"] == "withdrawn"
    assert await _status(request_id) == "withdrawn"
    assert (await api.get(theirs, headers=coach)).json()["allowed"] == []


async def test_coach_takes_a_player_off_the_waitlist(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    coach = await on_the_phone(teacher)
    ken = await world.player("Ken Watanabe")
    phone = await on_the_phone(ken)
    request_id = await _requested_booking(api, teacher, ken)
    card = (await api.get(f"/v1/coach/join-requests/{request_id}", headers=coach)).json()
    waits = await api.post(f"/v1/coach/join-requests/{request_id}/add-to-waitlist", headers=_new(coach), json={"version": card["version"]})
    assert waits.status_code == 200, waits.text[:300]
    assert await _status(request_id) == "waitlisted"
    place = (await api.get(f"/v1/bookings/{request_id}/wait-place", headers=phone)).json()
    path = f"/v1/coach/bookings/{request_id}/remove-from-waitlist"
    assert (await api.post(path, headers=_new(phone), json={"version": place["version"]})).status_code in (403, 404)
    off = await api.post(path, headers=_new(coach), json={"version": place["version"]})
    assert off.status_code == 200, off.text[:300]
    assert (off.json()["state"], off.json()["endReason"], off.json()["allowed"]) == ("ended", "removed", [])
    assert await _status(request_id) == "withdrawn"
    assert (await api.get(f"/v1/bookings/{request_id}/wait-place", headers=phone)).json()["endReason"] == "removed"
