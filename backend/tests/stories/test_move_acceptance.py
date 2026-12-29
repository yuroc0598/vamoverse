import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people


async def _private_world() -> tuple[dict, dict, str, str]:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    made = await world.lesson(teacher, kind="private", capacity=1, audience="all", priceCents=6000, methods=["cash"])
    session = {"id": await people.session_id(made["offering"]["id"])}
    player = await world.player()
    booking = await world.booked(player, session["id"], method="cash")
    return teacher, player, session["id"], booking["booking"]["id"]


async def _detail(api: httpx.AsyncClient, headers: dict, booking_id: str) -> dict:
    seen = await api.get(f"/v1/bookings/{booking_id}", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def test_private_move_pends_booking_and_accept_resolves(api: httpx.AsyncClient) -> None:
    teacher, player, session_id, booking_id = await _private_world()
    moved = await api.post(f"/v1/coach/sessions/{session_id}/move", headers=await on_the_phone(teacher), json={"startTime": "20:30"})
    assert moved.status_code == 200, moved.text[:200]
    pending = await _detail(api, await on_the_phone(player), booking_id)
    assert pending["booking"]["status"] == "confirmed"
    assert pending["change"]["state"] == "pending"
    assert isinstance(pending["change"]["rev"], str)
    assert pending["moveAsk"] is not None
    accepted = await api.post(f"/v1/bookings/{booking_id}/accept-change", headers=await on_the_phone(player))
    assert accepted.json() == {"bookingId": booking_id, "rev": pending["change"]["rev"]}
    resolved = await _detail(api, await on_the_phone(player), booking_id)
    assert resolved["change"]["state"] == "accepted"
    twice = await api.post(f"/v1/bookings/{booking_id}/accept-change", headers=await on_the_phone(player))
    assert refusal(twice)[0:2] == (409, "conflict"), twice.text[:200]


async def test_newer_move_invalidates_prior_acceptance(api: httpx.AsyncClient) -> None:
    teacher, player, session_id, booking_id = await _private_world()
    coach = await on_the_phone(teacher)
    phone = await on_the_phone(player)
    await api.post(f"/v1/coach/sessions/{session_id}/move", headers=coach, json={"startTime": "20:30"})
    first = (await _detail(api, phone, booking_id))["change"]
    await api.post(f"/v1/bookings/{booking_id}/accept-change", headers=phone)
    await api.post(f"/v1/coach/sessions/{session_id}/move", headers=coach, json={"startTime": "21:30"})
    second = (await _detail(api, phone, booking_id))["change"]
    assert (second["state"], second["rev"] != first["rev"]) == ("pending", True)


async def test_session_update_refuses_time_with_bookings_but_note_applies(api: httpx.AsyncClient) -> None:
    teacher, player, session_id, booking_id = await _private_world()
    coach = await on_the_phone(teacher)
    blocked = await api.patch(f"/v1/coach/sessions/{session_id}", headers=coach, json={"startTime": "20:30"})
    assert refusal(blocked)[0:2] == (409, "conflict"), blocked.text[:200]
    noted = await api.patch(f"/v1/coach/sessions/{session_id}", headers=coach, json={"note": "Bring water"})
    assert noted.status_code == 200, noted.text[:200]
    assert (await _detail(api, await on_the_phone(player), booking_id))["change"]["state"] == "none"


async def test_past_session_refuses_the_move(api: httpx.AsyncClient) -> None:
    teacher, player, session_id, booking_id = await _private_world()
    await _db.db.query(
        "UPDATE sessions SET starts_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '1 hour' WHERE id = $1", [session_id]
    )
    moved = await api.post(f"/v1/coach/sessions/{session_id}/move", headers=await on_the_phone(teacher), json={"startTime": "20:30"})
    assert refusal(moved)[0:2] == (409, "conflict"), moved.text[:200]
    assert (await _detail(api, await on_the_phone(player), booking_id))["change"]["state"] == "none"
