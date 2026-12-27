from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _class(api: httpx.AsyncClient) -> tuple[dict, dict[str, str], str, str]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    phone = await on_the_phone(teacher)
    court = (await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"name": "Center", "address": "12 Club Rd"})).json()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    lesson = await world.lesson(
        teacher,
        kind="group",
        title="Junior Development",
        capacity=8,
        priceCents=4000,
        methods=["cash"],
        audience="all",
        repeatWeekdays=[world.weekday_in(2)],
        endDate=world.in_days(16),
    )
    await db.db.query("UPDATE offerings SET court_id = $2 WHERE id = $1", [lesson["offering"]["id"], court["id"]])
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    sessions = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    return teacher, phone, row["slug"], sessions[0]["id"]


async def test_find_card_shows_class_place(api: httpx.AsyncClient) -> None:
    _, _, _, _ = await _class(api)
    seeker = await on_the_phone(await world.player("Maya Chen"))
    cards = (await api.get("/v1/search", headers=seeker, params={"q": "Junior"})).json()["sessions"]
    [card] = [c for c in cards if c.get("title") == "Junior Development"]
    assert card["placeText"] == "Center"


async def test_find_card_hides_place_when_courts_off(api: httpx.AsyncClient) -> None:
    _, coach_phone, _, _ = await _class(api)
    await api.patch("/v1/me/profile-visibility", headers=coach_phone, json={"homeCourts": False})
    seeker = await on_the_phone(await world.player("Maya Chen"))
    cards = (await api.get("/v1/search", headers=seeker, params={"q": "Junior"})).json()["sessions"]
    [card] = [c for c in cards if c.get("title") == "Junior Development"]
    assert card["placeText"] is None


async def test_coach_page_group_place_follows_switch(api: httpx.AsyncClient) -> None:
    _, coach_phone, slug, _ = await _class(api)
    seeker = await on_the_phone(await world.player("Maya Chen"))
    page = (await api.get(f"/v1/coaches/{slug}", headers=seeker)).json()
    [group] = [g for g in page["groups"] if g["title"] == "Junior Development"]
    assert group["placeText"] == "Center"
    await api.patch("/v1/me/profile-visibility", headers=coach_phone, json={"homeCourts": False})
    page = (await api.get(f"/v1/coaches/{slug}", headers=seeker)).json()
    [group] = [g for g in page["groups"] if g["title"] == "Junior Development"]
    assert group["placeText"] is None


async def test_session_page_place_follows_switch(api: httpx.AsyncClient) -> None:
    _, coach_phone, _, session_id = await _class(api)
    seeker = await on_the_phone(await world.player("Maya Chen"))
    view = (await api.get(f"/v1/sessions/{session_id}", headers=seeker)).json()["session"]
    assert view["locationName"] == "Center"
    assert view["locationAddress"] == "12 Club Rd"
    await api.patch("/v1/me/profile-visibility", headers=coach_phone, json={"homeCourts": False})
    view = (await api.get(f"/v1/sessions/{session_id}", headers=seeker)).json()["session"]
    assert view["locationName"] is None
    assert view["locationAddress"] is None


async def _player_id(user_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [user_id])
    return row["id"]


async def _place(api: httpx.AsyncClient, session_id: str, phone: dict[str, str]) -> tuple[str | None, str | None]:
    view = (await api.get(f"/v1/sessions/{session_id}", headers=phone)).json()["session"]
    return view["locationName"], view["locationAddress"]


async def test_session_page_place_coach_sees_with_switch_off(api: httpx.AsyncClient) -> None:
    _, coach_phone, _, session_id = await _class(api)
    await api.patch("/v1/me/profile-visibility", headers=coach_phone, json={"homeCourts": False})
    assert await _place(api, session_id, coach_phone) == ("Center", "12 Club Rd")


async def test_session_page_place_booked_player_sees_with_switch_off(api: httpx.AsyncClient) -> None:
    _, coach_phone, _, session_id = await _class(api)
    maya = await world.player("Maya Chen")
    booked = await api.post(
        "/v1/bookings", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id, "method": "cash"}
    )
    assert booked.status_code == 201, booked.text[:200]
    await api.patch("/v1/me/profile-visibility", headers=coach_phone, json={"homeCourts": False})
    assert await _place(api, session_id, await on_the_phone(maya)) == ("Center", "12 Club Rd")


async def test_session_page_place_parent_sees_with_switch_off(api: httpx.AsyncClient) -> None:
    _, coach_phone, _, session_id = await _class(api)
    dave = await world.player("Dave Kim")
    noah = await world.junior(dave, "Noah Kim", 2015)
    booked = await api.post(
        "/v1/bookings",
        headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "playerIds": [noah["id"]], "method": "cash"},
    )
    assert booked.status_code == 201, booked.text[:200]
    await api.patch("/v1/me/profile-visibility", headers=coach_phone, json={"homeCourts": False})
    assert await _place(api, session_id, await on_the_phone(dave)) == ("Center", "12 Club Rd")


async def test_session_page_place_invitee_sees_with_switch_off(api: httpx.AsyncClient) -> None:
    teacher, coach_phone, _, session_id = await _class(api)
    maya = await world.player("Maya Chen")
    other = await world.lesson(teacher, kind="group", title="Other Clinic", capacity=8, priceCents=100, methods=["cash"], audience="all")
    [first] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [other["offering"]["id"]])
    prior = await api.post(
        "/v1/bookings", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"sessionId": first["id"], "method": "cash"}
    )
    assert prior.status_code == 201, prior.text[:200]
    invited = await api.post(
        f"/v1/coach/sessions/{session_id}/invites",
        headers={**coach_phone, "Idempotency-Key": uuid4().hex},
        json={"playerId": await _player_id(maya["userId"])},
    )
    assert invited.status_code == 201, invited.text[:200]
    await api.patch("/v1/me/profile-visibility", headers=coach_phone, json={"homeCourts": False})
    assert await _place(api, session_id, await on_the_phone(maya)) == ("Center", "12 Club Rd")


async def test_session_page_place_waitlister_sees_with_switch_off(api: httpx.AsyncClient) -> None:
    _, coach_phone, _, session_id = await _class(api)
    await db.db.query("UPDATE sessions SET capacity = 1 WHERE id = $1", [session_id])
    full = await world.player("Full House")
    filled = await api.post(
        "/v1/bookings", headers={**(await on_the_phone(full)), "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id, "method": "cash"}
    )
    assert filled.status_code == 201, filled.text[:200]
    maya = await world.player("Maya Chen")
    waiting = await api.post(
        "/v1/bookings",
        headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "waitlistPlayerIds": [await _player_id(maya["userId"])], "method": "cash"},
    )
    assert waiting.status_code == 201, waiting.text[:200]
    await api.patch("/v1/me/profile-visibility", headers=coach_phone, json={"homeCourts": False})
    assert await _place(api, session_id, await on_the_phone(maya)) == ("Center", "12 Club Rd")


async def test_session_page_place_requester_sees_with_switch_off(api: httpx.AsyncClient) -> None:
    _, coach_phone, _, session_id = await _class(api)
    maya = await world.player("Maya Chen")
    asked = await api.post(
        "/v1/bookings",
        headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "requestPlayerIds": [await _player_id(maya["userId"])], "method": "cash"},
    )
    assert asked.status_code == 201, asked.text[:200]
    await api.patch("/v1/me/profile-visibility", headers=coach_phone, json={"homeCourts": False})
    assert await _place(api, session_id, await on_the_phone(maya)) == ("Center", "12 Club Rd")


async def test_session_page_place_offeree_sees_with_switch_off(api: httpx.AsyncClient) -> None:
    _, coach_phone, _, session_id = await _class(api)
    await db.db.query("UPDATE sessions SET capacity = 1 WHERE id = $1", [session_id])
    full = await world.player("Full House")
    filled = await api.post(
        "/v1/bookings", headers={**(await on_the_phone(full)), "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id, "method": "cash"}
    )
    assert filled.status_code == 201, filled.text[:200]
    [booking] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND status IN ('held', 'confirmed')", [session_id])
    maya = await world.player("Maya Chen")
    waiting = await api.post(
        "/v1/bookings",
        headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "waitlistPlayerIds": [await _player_id(maya["userId"])], "method": "cash"},
    )
    assert waiting.status_code == 201, waiting.text[:200]
    cancelled = await api.post(f"/v1/bookings/{booking['id']}/cancel", headers={**(await on_the_phone(full)), "Idempotency-Key": uuid4().hex}, json={})
    assert cancelled.status_code == 200, cancelled.text[:200]
    [offered] = await db.db.query("SELECT status FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, await _player_id(maya["userId"])])
    assert offered["status"] == "offered"
    await api.patch("/v1/me/profile-visibility", headers=coach_phone, json={"homeCourts": False})
    assert await _place(api, session_id, await on_the_phone(maya)) == ("Center", "12 Club Rd")


async def test_class_without_court_has_no_place(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    await world.lesson(teacher, kind="group", title="No Place Clinic", capacity=8, priceCents=4000, methods=["cash"], audience="all")
    seeker = await on_the_phone(await world.player("Maya Chen"))
    cards = (await api.get("/v1/search", headers=seeker, params={"q": "No Place"})).json()["sessions"]
    [card] = [c for c in cards if c.get("title") == "No Place Clinic"]
    assert card["placeText"] is None
