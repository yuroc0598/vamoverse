import re
from datetime import date
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


def _weekday(n: int) -> int:
    return date.fromisoformat(world.in_days(n)).isoweekday() % 7


async def _join(api: httpx.AsyncClient, teacher: dict, maya: dict) -> None:
    [code] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post(
        "/v1/me/coaches",
        headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"code": code["code"], "playerId": maya["playerId"]},
        timeout=120.0,
    )
    assert joined.status_code in (200, 201), joined.text[:300]


async def _move(api: httpx.AsyncClient, thead: dict, oid: str, body: dict) -> httpx.Response:
    return await api.post(f"/v1/coach/offerings/{oid}/move", headers={**thead, "Idempotency-Key": uuid4().hex}, json=body, timeout=120.0)


async def test_invite_multislot_day_change_cancels_and_reinvites(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    maya, _ = await people.player("Maya Chen")
    await _join(api, teacher, maya)
    created = await api.post(
        "/v1/coach/offerings",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "startDate": world.in_days(2),
            "startTime": "17:00",
            "durationMinutes": 60,
            "repeatWeekdays": [_weekday(2)],
            "holidays": "keep",
            "forPlayerId": maya["playerId"],
        },
        timeout=120.0,
    )
    assert created.status_code in (200, 201), created.text[:300]
    oid = created.json()["offering"]["id"]
    made = created.json()["sessionsCreated"]
    assert made > 2
    old_ids = [r["id"] for r in await database.query("SELECT id FROM sessions WHERE offering_id = $1", [oid])]
    moved = await _move(api, thead, oid, {"slotsPerDay": 2})
    assert moved.status_code == 200, moved.text[:300]
    old = await database.query("SELECT status FROM sessions WHERE id = ANY($1::text[])", [old_ids])
    assert old and all(r["status"] == "cancelled" for r in old)
    fresh = await database.query(
        "SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS local,"
        " (SELECT count(*)::int FROM bookings b WHERE b.session_id = sessions.id AND b.status = 'invited') AS invited"
        " FROM sessions WHERE offering_id = $1 AND status = 'scheduled'",
        [oid],
    )
    assert len(fresh) == made * 2
    assert all(r["local"] in ("17:00", "18:00") and r["invited"] == 1 for r in fresh)
    [maya_user] = await database.query("SELECT user_id AS id FROM players WHERE id = $1", [maya["playerId"]])
    told = await database.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = 'session.moved'", [maya_user["id"]])
    assert len(told) == 1
    assert re.match(
        r"^Your private lessons with Alex Rivera are now on [A-Z][a-z]+days at 5 PM, from [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}\. Confirm all \d+ lessons\.$",
        told[0]["title"],
    )


async def test_public_multislot_day_change_keeps_booked_and_regrows(api: httpx.AsyncClient, database: db.Db) -> None:
    _, thead = await people.coach()
    created = await api.post(
        "/v1/coach/offerings",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "private",
            "title": "Two-a-day",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "startDate": world.in_days(2),
            "startTime": "17:00",
            "durationMinutes": 60,
            "slotsPerDay": 2,
            "repeatWeekdays": [_weekday(2)],
            "holidays": "keep",
        },
        timeout=120.0,
    )
    assert created.status_code in (200, 201), created.text[:300]
    oid = created.json()["offering"]["id"]
    [first] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [oid])
    maya, _ = await people.player("Maya Chen")
    await people.book(api, maya, first["id"], method="cash")
    new_day = _weekday(4)
    moved = await _move(api, thead, oid, {"repeatWeekdays": [new_day], "startDate": world.in_days(4), "startTime": "18:00"})
    assert moved.status_code == 200, moved.text[:300]
    assert moved.json()["keptWithBookings"] == 1
    [kept] = await database.query("SELECT status, detached FROM sessions WHERE id = $1", [first["id"]])
    assert (kept["status"], kept["detached"]) == ("scheduled", True)
    fresh = await database.query("SELECT count(*)::int AS n FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND NOT detached", [oid])
    assert fresh[0]["n"] > 0
    pruned = await database.query(
        "SELECT 1 FROM sessions WHERE offering_id = $1 AND id <> $2 AND NOT detached AND starts_at < $3::timestamptz",
        [oid, first["id"], world.in_days(4)],
    )
    assert pruned == []
