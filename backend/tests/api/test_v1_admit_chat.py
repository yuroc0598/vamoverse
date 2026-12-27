from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _lines(teacher: dict, payer: dict) -> list[tuple]:
    [thread] = await db.db.query(
        "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'",
        [teacher["providerId"], payer["userId"]],
    )
    rows = await db.db.query("SELECT audience, body, update_kind FROM messages WHERE conversation_id = $1 ORDER BY created_at, audience", [thread["id"]])
    return [(r["audience"], r["body"], r["update_kind"]) for r in rows]


async def test_admit_writes_chat_lines_once(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Admit Al")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="group", capacity=1, priceCents=4000, methods=["venmo"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await world.booked(await world.player("Seat Ted"), session["id"], method="venmo")
    gus = await world.player("Gus Wait")
    mine = await on_the_phone(gus)
    joined = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "waitlistPlayerIds": [gus["playerId"]]}
    )
    assert joined.status_code == 201, joined.text[:200]
    booking_id = joined.json()["waitlisted"][0]["id"]
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session["id"]])
    coach = await on_the_phone(teacher)
    admitted = await api.post(f"/v1/coach/bookings/{booking_id}/admit", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert admitted.status_code == 200, admitted.text[:300]
    lines = await _lines(teacher, gus)
    kinds = sorted((aud, kind) for aud, _, kind in lines)
    assert ("coach", "booking_confirmed") in kinds
    assert ("others", "booking_confirmed") in kinds
    assert ("coach", "join_request") in kinds
    assert ("others", "join_request") in kinds
    bodies = " ".join(body for _, body, _ in lines)
    assert "Clinic" in bodies and "Gus" in bodies
    again = await api.post(f"/v1/coach/bookings/{booking_id}/admit", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert refusal(again)[2] == "not_waiting"
    assert await _lines(teacher, gus) == lines
