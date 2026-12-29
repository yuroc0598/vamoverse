import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people


async def _overlapping() -> tuple[dict, dict, str, str]:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    first = await world.lesson(teacher, kind="private", capacity=1, audience="all", priceCents=0, startTime="16:00", durationMinutes=60)
    second = await world.lesson(teacher, kind="private", capacity=1, audience="all", priceCents=0, startTime="16:30", durationMinutes=60)
    a = {"id": await people.session_id(first["offering"]["id"])}
    b = {"id": await people.session_id(second["offering"]["id"])}
    return teacher, await on_the_phone(teacher), a["id"], b["id"]


async def _status(booking_id: str) -> str:
    [row] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    return row["status"]


async def test_waitlist_is_not_promoted_into_an_overlapping_slot(api: httpx.AsyncClient) -> None:
    teacher, _coach, first, second = await _overlapping()
    a = await world.player("Ann Player")
    b = await world.player("Bea Player")
    e = await world.player("Eve Player")
    on_second = await api.post("/v1/bookings", headers=await on_the_phone(a), json={"sessionId": second})
    assert on_second.status_code == 201, on_second.text[:200]
    waiting = await api.post("/v1/bookings", headers=await on_the_phone(b), json={"sessionId": second})
    assert waiting.json()["booking"]["status"] == "waitlisted"
    [offering] = await _db.db.query("SELECT offering_id AS id FROM sessions WHERE id = $1", [first])
    [who] = await _db.db.query("SELECT display_name AS name FROM players WHERE user_id = $1 AND removed_at IS NULL", [e["userId"]])
    await _db.db.query(
        "INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents)"
        " VALUES ('bkg_force_gap', $1, $2, $3, $4, $5, $6, 'confirmed', 0)",
        [first, offering["id"], teacher["providerId"], await people.player_id(e["userId"]), who["name"], e["userId"]],
    )
    cancelled = await api.post(f"/v1/bookings/{on_second.json()['booking']['id']}/cancel", headers=await on_the_phone(a), json={})
    assert cancelled.status_code == 200, cancelled.text[:200]
    assert await _status(waiting.json()["booking"]["id"]) == "waitlisted"


async def test_approve_into_an_overlapping_slot_is_refused(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    first = await world.lesson(teacher, kind="private", capacity=1, audience="all", priceCents=0, startTime="16:00", durationMinutes=60)
    second = await world.lesson(
        teacher, kind="private", capacity=1, audience="all", priceCents=0, startTime="16:30", durationMinutes=60, levelTiers=["advanced"]
    )
    a_id = {"id": await people.session_id(first["offering"]["id"])}
    b_id = {"id": await people.session_id(second["offering"]["id"])}
    a = await world.player("Ann Player")
    b = await world.player("Bea Player")
    request = await api.post("/v1/bookings", headers=await on_the_phone(a), json={"sessionId": b_id["id"]})
    assert request.json()["booking"]["status"] == "requested", request.text[:200]
    other = await api.post("/v1/bookings", headers=await on_the_phone(b), json={"sessionId": a_id["id"]})
    assert other.status_code == 201, other.text[:200]
    denied = await api.post(f"/v1/coach/bookings/{request.json()['booking']['id']}/approve", headers=coach, json={})
    assert refusal(denied)[0:2] == (409, "conflict"), denied.text[:200]
    assert "already have a booked session" in denied.json()["error"]["message"]
