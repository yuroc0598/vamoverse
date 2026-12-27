from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def test_old_invite_leaves_request_open(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach', private_minutes = 60, rate_private_cents = 9000 WHERE id = $1", [teacher["providerId"]])
    maya = await world.player("Maya Ask")
    feeder = await world.lesson(teacher, kind="group", capacity=40, startDate=world.in_days(9))
    [feeder_row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [feeder["offering"]["id"]])
    await world.booked(maya, feeder_row["id"], method="venmo")
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    coach = await on_the_phone(teacher)
    solo = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"])
    [s1] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [solo["offering"]["id"]])
    first = await api.post(f"/v1/coach/sessions/{s1['id']}/invites", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"playerId": me["id"]})
    assert first.status_code == 201, first.text[:200]
    mine = await on_the_phone(maya)
    asked = await api.post(
        "/v1/lesson-requests",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"coachProviderId": teacher["providerId"], "playerId": me["id"], "kind": "private"},
    )
    assert asked.status_code == 201, asked.text[:300]
    request_id = asked.json()["requestId"]
    card = await api.get(f"/v1/coach/lesson-requests/{request_id}", headers=coach)
    assert card.status_code == 200, card.text[:200]
    assert card.json()["state"] == "open"
    solo2 = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"], startTime="19:00")
    [s2] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [solo2["offering"]["id"]])
    second = await api.post(f"/v1/coach/sessions/{s2['id']}/invites", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"playerId": me["id"]})
    assert second.status_code == 201, second.text[:200]
    again = await api.get(f"/v1/coach/lesson-requests/{request_id}", headers=coach)
    assert (again.json()["state"], again.json()["answeredBy"]) == ("invited", "invite")
