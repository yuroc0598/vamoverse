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


def _day_name(n: int) -> str:
    return date.fromisoformat(world.in_days(n)).strftime("%A")


async def _move(api: httpx.AsyncClient, thead: dict, oid: str, body: dict) -> httpx.Response:
    return await api.post(f"/v1/coach/offerings/{oid}/move", headers={**thead, "Idempotency-Key": uuid4().hex}, json=body, timeout=120.0)


async def _patch(api: httpx.AsyncClient, thead: dict, oid: str, body: dict) -> httpx.Response:
    return await api.patch(f"/v1/coach/offerings/{oid}", headers=thead, json=body, timeout=120.0)


async def _join(api: httpx.AsyncClient, teacher: dict, maya: dict) -> None:
    [code] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post(
        "/v1/me/coaches",
        headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"code": code["code"], "playerId": maya["playerId"]},
        timeout=120.0,
    )
    assert joined.status_code in (200, 201), joined.text[:300]


async def _private_series(api: httpx.AsyncClient, thead: dict, maya: dict) -> dict:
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
    return created.json()


async def test_moves_series_with_booked_session_and_tells_family(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach("Coach Alex")
    made = await world.lesson(
        teacher,
        title="Group",
        capacity=6,
        methods=["cash"],
        priceCents=3000,
        startDate=world.in_days(2),
        startTime="17:00",
        repeatWeekdays=[_weekday(2)],
    )
    oid = made["offering"]["id"]
    ids = await people.session_ids(oid)
    maya, _ = await people.player("Maya Chen")
    await people.book(api, maya, ids[0], method="cash")
    moved = await _move(api, thead, oid, {"startTime": "17:30"})
    assert moved.status_code == 200, moved.text[:300]
    assert moved.json()["keptWithBookings"] == 0
    rows = await database.query(
        "SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS local,"
        " to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS day"
        " FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at",
        [oid],
    )
    assert rows[0] == {"local": "17:30", "day": world.in_days(2)}
    assert [r for r in rows if r["day"] == world.in_days(2)] == [rows[0]]
    assert {r["local"] for r in rows} == {"17:30"}
    [maya_user] = await database.query("SELECT user_id AS id FROM players WHERE id = $1", [maya["playerId"]])
    told = await database.query("SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'session.moved'", [maya_user["id"]])
    assert len(told) == 1
    assert re.match(r"^Your group lessons with Coach Alex are now on [A-Z][a-z]+days at 5:30 PM\.$", told[0]["title"])
    assert re.match(r"^New dates: [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2}\. Can’t make it\? Cancel free from your booking\.$", told[0]["body"])


async def test_moves_student_series_to_new_time_with_notice(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    maya, _ = await people.player("Maya Chen")
    await _join(api, teacher, maya)
    body = await _private_series(api, thead, maya)
    oid = body["offering"]["id"]
    result = await _move(api, thead, oid, {"startTime": "17:30"})
    assert result.status_code == 200, result.text[:300]
    assert result.json()["keptWithBookings"] == 0
    rows = await database.query(
        "SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS local,"
        " (SELECT count(*)::int FROM bookings b WHERE b.session_id = s.id AND b.status = 'invited') AS invited"
        " FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled'",
        [oid],
    )
    assert len(rows) == body["sessionsCreated"]
    assert all(r["local"] == "17:30" and r["invited"] == 1 for r in rows)
    [maya_user] = await database.query("SELECT user_id AS id FROM players WHERE id = $1", [maya["playerId"]])
    told = await database.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = 'session.moved'", [maya_user["id"]])
    assert len(told) == 1
    assert re.match(
        rf"^Your {_day_name(2)} private lessons now start at 5:30 PM, from [A-Z][a-z]{{2}}, [A-Z][a-z]{{2}} \d{{1,2}}\. Still waiting for you to confirm\.$",
        told[0]["title"],
    )
    again = await _move(api, thead, oid, {"startTime": "17:30", "title": "Private lesson"})
    assert again.status_code == 200, again.text[:300]
    again_told = await database.query("SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'session.moved'", [maya_user["id"]])
    assert len(again_told) == 1


async def test_moves_student_lessons_to_new_days_with_one_notice(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    maya, _ = await people.player("Maya Chen")
    await _join(api, teacher, maya)
    body = await _private_series(api, thead, maya)
    oid = body["offering"]["id"]
    [maya_user] = await database.query("SELECT user_id AS id FROM players WHERE id = $1", [maya["playerId"]])
    new_day = _weekday(4)
    new_body = {"repeatWeekdays": [new_day], "startDate": world.in_days(4), "startTime": "18:00"}
    refused = await _patch(api, thead, oid, new_body)
    assert refused.status_code == 409, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] == "move_needed"
    assert refused.json()["error"]["details"]["id"] == oid
    preview = await api.post(f"/v1/coach/offerings/{oid}/move-preview", headers=thead, json=new_body, timeout=120.0)
    assert preview.status_code == 200, preview.text[:300]
    assert re.match(r"^[A-Z][a-z]{2}.* → .+\. Maya Chen will be told\. They can cancel free until it starts\.", preview.json()["text"])
    silent = await database.query("SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'session.moved'", [maya_user["id"]])
    assert silent == []
    moved = await _move(api, thead, oid, new_body)
    assert moved.status_code == 200, moved.text[:300]
    assert re.search(r"told", moved.json()["message"])
    rows = await database.query(
        "SELECT extract(dow FROM s.starts_at AT TIME ZONE 'America/Los_Angeles')::int AS weekday,"
        " to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS local,"
        " (SELECT count(*)::int FROM bookings b WHERE b.session_id = s.id AND b.status = 'invited' AND b.player_id = $2) AS invited"
        " FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled'",
        [oid, maya["playerId"]],
    )
    assert len(rows) > 0
    assert all(r["weekday"] == new_day and r["local"] == "18:00" and r["invited"] == 1 for r in rows)
    moved_notes = await database.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = 'session.moved'", [maya_user["id"]])
    assert [n["title"] for n in moved_notes] == [f"Your private lessons with Alex Rivera are now on {_day_name(4)}s at 6 PM."]
