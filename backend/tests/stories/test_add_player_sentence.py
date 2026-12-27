from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def test_added_to_one_lesson_names_the_slot(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    parent = await world.player("Pat Parent")
    coach = await on_the_phone(teacher)
    mine = await on_the_phone(parent)
    warmup = await world.lesson(teacher, kind="private", capacity=1, priceCents=0, startTime="10:00")
    [warmup_session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [warmup["offering"]["id"]])
    booked = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": warmup_session["id"]})
    assert booked.status_code == 201, booked.text[:300]
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=0, startTime="11:00")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    added = await api.post(f"/v1/coach/sessions/{session['id']}/players", headers=keyed(coach), json={"playerId": player["id"]})
    assert added.status_code == 201, added.text[:300]
    [row] = await db.db.query(
        "SELECT to_char(s.starts_at AT TIME ZONE o.timezone, 'Dy, Mon FMDD') AS day,"
        " to_char(s.starts_at AT TIME ZONE o.timezone, 'FMHH AM') AS time"
        " FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1",
        [session["id"]],
    )
    assert added.json()["message"] == f"Added {parent['displayName']} to {row['day']} at {row['time']}. Pat needs to confirm."
