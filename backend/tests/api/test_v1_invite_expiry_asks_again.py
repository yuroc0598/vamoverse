from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def test_time_expired_invite_asks_again_without_job(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Stuck")
    await db.db.query(
        "UPDATE providers SET private_minutes = 60, rate_private_cents = 9000, safety_status = 'verified', venmo_handle = 'alex-stuck' WHERE id = $1",
        [teacher["providerId"]],
    )
    payer = await world.player("Maya Stuck")
    asked = await api.post(
        "/v1/lesson-requests",
        headers=_new(await on_the_phone(payer)),
        json={"coachProviderId": teacher["providerId"], "playerId": payer["playerId"], "kind": "private"},
    )
    assert asked.status_code == 201, asked.text[:300]
    request_id = asked.json()["requestId"]
    feeder = await world.lesson(teacher, kind="group", capacity=40, startDate=world.in_days(9))
    [frow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [feeder["offering"]["id"]])
    await world.booked(payer, frow["id"], method="venmo")
    made = await api.post(
        "/v1/coach/offerings",
        headers=_new(await on_the_phone(teacher)),
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["venmo"],
            "startDate": world.in_days(3),
            "startTime": "19:00",
            "durationMinutes": 60,
            "forPlayerId": payer["playerId"],
        },
    )
    assert made.status_code == 201, made.text[:300]
    [invite] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND status = 'invited'", [made.json()["sessionId"]])
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 hour' WHERE id = $1", [invite["id"]])
    seen = await api.get(
        "/v1/lesson-requests/availability",
        headers=await on_the_phone(payer),
        params={"coachProviderId": teacher["providerId"]},
    )
    assert seen.status_code == 200, seen.text[:200]
    [mine] = [p for p in seen.json()["players"] if p["playerId"] == payer["playerId"]]
    assert mine["alreadyAsked"] is False
    again = await api.post(
        "/v1/lesson-requests",
        headers=_new(await on_the_phone(payer)),
        json={"coachProviderId": teacher["providerId"], "playerId": payer["playerId"], "kind": "private"},
    )
    assert again.status_code == 201, again.text[:300]
    [old] = await db.db.query("SELECT status FROM lesson_requests WHERE id = $1", [request_id])
    assert old["status"] == "ended"
    twice = await api.post(
        "/v1/lesson-requests",
        headers=_new(await on_the_phone(payer)),
        json={"coachProviderId": teacher["providerId"], "playerId": payer["playerId"], "kind": "private"},
    )
    assert refusal(twice) == (409, "conflict", "already_open")
