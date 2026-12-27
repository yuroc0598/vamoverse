from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db
from app.core.ids import new_id
from tests import world
from tests.api.people import on_the_phone


async def _requested(teacher: dict, user_id: str, player_id: str) -> str:
    request_id = new_id("lrq")
    await db.db.query(
        "INSERT INTO lesson_requests (id, coach_provider_id, player_id, booked_by_user_id, status, kind) VALUES ($1, $2, $3, $4, 'requested', 'private')",
        [request_id, teacher["providerId"], player_id, user_id],
    )
    return request_id


async def _confirm_lines(booking_id: str) -> list[tuple]:
    rows = await db.db.query(r"SELECT audience FROM messages WHERE event_key LIKE 'booking\_confirmed:%' AND subject_id = $1 ORDER BY audience", [booking_id])
    return [r["audience"] for r in rows]


async def _coach() -> dict:
    teacher = await world.coach("Book Bea")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach', safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher


async def test_self_book_answers_the_request(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Book Bob")
    request_id = await _requested(teacher, payer["userId"], payer["playerId"])
    solo = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["venmo"], audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [solo["offering"]["id"]])
    made = await api.post(
        "/v1/bookings",
        headers={**await on_the_phone(payer), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session["id"], "playerIds": [payer["playerId"]], "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:200]
    [row] = await db.db.query("SELECT status FROM lesson_requests WHERE id = $1", [request_id])
    assert row["status"] == "accepted"
    assert await _confirm_lines(made.json()["booking"]["id"]) == ["coach", "others"]


async def test_family_book_answers_the_child_request(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    mom = await world.player("Book Mom")
    kid = await world.junior(mom, "Kid Kyle", 2016)
    request_id = await _requested(teacher, mom["userId"], kid["id"])
    solo = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        priceCents=4000,
        methods=["venmo"],
        audience="all",
        startDate=world.in_days(2),
        repeatWeekdays=[world.weekday_in(2)],
        end_date=world.in_days(9),
    )
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [solo["offering"]["id"]])
    made = await api.post(
        "/v1/bookings",
        headers={**await on_the_phone(mom), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session["id"], "playerIds": [kid["id"]], "method": "venmo", "repeat": {"untilDate": world.in_days(9)}},
    )
    assert made.status_code == 201, made.text[:300]
    [row] = await db.db.query("SELECT status FROM lesson_requests WHERE id = $1", [request_id])
    assert row["status"] == "accepted"
    assert await _confirm_lines(made.json()["bookings"][0]["id"]) == ["coach", "others"]
