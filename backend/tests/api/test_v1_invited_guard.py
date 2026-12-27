from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _class() -> tuple[dict, dict[str, str], str]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    phone = await on_the_phone(teacher)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    lesson = await world.lesson(teacher, kind="group", title="Friday Group", capacity=8, priceCents=4000, methods=["cash"], audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    return teacher, phone, session["id"]


async def _player_id(user_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [user_id])
    return row["id"]


async def _student(api: httpx.AsyncClient, teacher: dict, name: str) -> tuple[dict, dict[str, str]]:
    player = await world.player(name)
    phone = await on_the_phone(player)
    other = await world.lesson(teacher, kind="group", title="Other Clinic", capacity=8, priceCents=100, methods=["cash"], audience="all")
    [first] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [other["offering"]["id"]])
    prior = await api.post("/v1/bookings", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"sessionId": first["id"], "method": "cash"})
    assert prior.status_code == 201, prior.text[:200]
    return player, phone


async def _invite(api: httpx.AsyncClient, coach_phone: dict[str, str], session_id: str, player_id: str) -> str:
    invited = await api.post(f"/v1/coach/sessions/{session_id}/invites", headers={**coach_phone, "Idempotency-Key": uuid4().hex}, json={"playerId": player_id})
    assert invited.status_code == 201, invited.text[:200]
    return invited.json()["bookingId"]


async def test_booking_invited_date_answers_already_invited(api: httpx.AsyncClient) -> None:
    teacher, coach_phone, session_id = await _class()
    maya, maya_phone = await _student(api, teacher, "Maya Chen")
    booking_id = await _invite(api, coach_phone, session_id, await _player_id(maya["userId"]))
    again = await api.post("/v1/bookings", headers={**maya_phone, "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id, "method": "cash"})
    assert again.status_code == 409, again.text[:200]
    body = again.json()["error"]
    assert body["message"] == "You’re invited already."
    assert body["details"]["reason"] == "already_invited"
    assert body["details"]["bookingId"] == booking_id


async def test_waitlisting_invited_date_answers_already_invited(api: httpx.AsyncClient) -> None:
    teacher, coach_phone, session_id = await _class()
    maya, maya_phone = await _student(api, teacher, "Maya Chen")
    booking_id = await _invite(api, coach_phone, session_id, await _player_id(maya["userId"]))
    wait = await api.post(
        "/v1/bookings",
        headers={**maya_phone, "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "waitlistPlayerIds": [await _player_id(maya["userId"])], "method": "cash"},
    )
    assert wait.status_code == 409, wait.text[:200]
    body = wait.json()["error"]
    assert body["details"]["reason"] == "already_invited"
    assert body["details"]["bookingId"] == booking_id


async def test_invited_child_names_child(api: httpx.AsyncClient) -> None:
    teacher, coach_phone, session_id = await _class()
    dave = await world.player("Dave Kim")
    dave_phone = await on_the_phone(dave)
    noah = await world.junior(dave, "Noah Kim", 2015)
    other = await world.lesson(teacher, kind="group", title="Other Clinic", capacity=8, priceCents=100, methods=["cash"], audience="all")
    [first] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [other["offering"]["id"]])
    prior = await api.post(
        "/v1/bookings",
        headers={**dave_phone, "Idempotency-Key": uuid4().hex},
        json={"sessionId": first["id"], "playerIds": [noah["id"]], "method": "cash"},
    )
    assert prior.status_code == 201, prior.text[:200]
    await _invite(api, coach_phone, session_id, noah["id"])
    again = await api.post(
        "/v1/bookings",
        headers={**dave_phone, "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "playerIds": [noah["id"]], "method": "cash"},
    )
    assert again.status_code == 409, again.text[:200]
    assert again.json()["error"]["message"] == "Noah is invited already."


async def test_coach_reinvite_stays_idempotent(api: httpx.AsyncClient) -> None:
    teacher, coach_phone, session_id = await _class()
    maya, _ = await _student(api, teacher, "Maya Chen")
    first = await _invite(api, coach_phone, session_id, await _player_id(maya["userId"]))
    second = await api.post(
        f"/v1/coach/sessions/{session_id}/invites",
        headers={**coach_phone, "Idempotency-Key": uuid4().hex},
        json={"playerId": await _player_id(maya["userId"])},
    )
    assert second.status_code == 201, second.text[:200]
    assert second.json()["bookingId"] == first
