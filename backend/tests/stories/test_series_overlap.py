import re
from datetime import date
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.stories import people


def _lesson(title: str, **extra: object) -> dict:
    return {
        "kind": "private",
        "title": title,
        "capacity": 1,
        "priceCents": 9000,
        "methods": ["cash"],
        "startDate": world.in_days(3),
        "startTime": "18:00",
        "durationMinutes": 60,
        **extra,
    }


async def _create(api: httpx.AsyncClient, thead: dict, body: dict) -> httpx.Response:
    return await api.post("/v1/coach/offerings", headers={**thead, "Idempotency-Key": uuid4().hex}, json=body, timeout=120.0)


async def test_create_refuses_clash_names_empty_offers_choices(api: httpx.AsyncClient, database: db.Db) -> None:
    _, thead = await people.coach()
    first = await _create(api, thead, _lesson("Private lesson"))
    assert first.status_code in (200, 201), first.text[:300]
    booked_id = first.json()["sessionId"]
    maya, _ = await people.player("Maya Chen")
    await people.book(api, maya, booked_id, method="cash")
    clash = await _create(api, thead, _lesson("Second"))
    assert clash.status_code == 409, clash.text[:300]
    assert clash.json()["error"]["details"]["reason"] == "clash"
    assert clash.json()["error"]["details"]["other"]["title"] == "Private lesson"
    assert re.match(r"^Private lesson, 6–7 PM, is at the same time\.$", clash.json()["error"]["message"])
    open_lesson = await _create(api, thead, _lesson("Open private", startTime="20:00"))
    assert open_lesson.status_code in (200, 201), open_lesson.text[:300]
    empty_id = open_lesson.json()["sessionId"]
    asked = await _create(api, thead, _lesson("Sarah’s lesson", startTime="20:00"))
    assert asked.status_code == 409, asked.text[:300]
    assert asked.json()["error"]["details"]["reason"] == "overlap_empty"
    assert asked.json()["error"]["details"]["emptySessionIds"] == [empty_id]
    assert asked.json()["error"]["details"]["choices"] == {"remove": "Remove it and publish", "keep": "Keep both and publish", "cancel": "Cancel"}
    assert re.match(r"^You already have an open Open private at 8:00 – 9:00 PM on [A-Z][a-z]+, [A-Z][a-z]{2} \d{1,2}\.$", asked.json()["error"]["message"])
    placed = await _create(api, thead, {**_lesson("Sarah’s lesson", startTime="20:00"), "allowOverlap": True, "removeEmpty": True})
    assert placed.status_code in (200, 201), placed.text[:300]
    assert isinstance(placed.json()["sessionId"], str)
    [empty] = await database.query("SELECT status FROM sessions WHERE id = $1", [empty_id])
    assert empty["status"] == "cancelled"
    [n] = await database.query("SELECT count(*)::int AS n FROM offerings")
    assert n["n"] == 3


async def test_move_refuses_booked_day_and_clears_empty_series(api: httpx.AsyncClient, database: db.Db) -> None:
    _, thead = await people.coach()

    def series(title: str, n: int) -> dict:
        day = date.fromisoformat(world.in_days(n)).isoweekday() % 7
        return {
            "kind": "private",
            "title": title,
            "capacity": 1,
            "methods": ["cash"],
            "priceCents": 9000,
            "startDate": world.in_days(n),
            "startTime": "18:00",
            "durationMinutes": 60,
            "repeatWeekdays": [day],
            "holidays": "keep",
        }

    moving = await _create(api, thead, series("Moving private", 2))
    assert moving.status_code in (200, 201), moving.text[:300]
    moving_id = moving.json()["offering"]["id"]
    booked = await _create(api, thead, series("Booked private", 3))
    assert booked.status_code in (200, 201), booked.text[:300]
    [booked_session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [booked.json()["offering"]["id"]])
    maya, _ = await people.player("Maya Chen")
    await people.book(api, maya, booked_session["id"], method="cash")
    day3 = date.fromisoformat(world.in_days(3)).isoweekday() % 7
    clash = await api.post(
        f"/v1/coach/offerings/{moving_id}/move", headers=thead, json={"repeatWeekdays": [day3], "startDate": world.in_days(3)}, timeout=120.0
    )
    assert clash.status_code == 409, clash.text[:300]
    assert clash.json()["error"]["details"]["reason"] == "overlap_booked"
    assert clash.json()["error"]["details"]["sessionId"] == booked_session["id"]
    assert re.match(
        r"^You already have Booked private with Maya Chen at 6:00 – 7:00 PM on [A-Z][a-z]+, [A-Z][a-z]{2} \d{1,2}\. Pick another time\.$",
        clash.json()["error"]["message"],
    )
    [row] = await database.query("SELECT repeat_weekdays AS days FROM offerings WHERE id = $1", [moving_id])
    day2 = date.fromisoformat(world.in_days(2)).isoweekday() % 7
    assert row["days"] == [day2]
    empty = await _create(api, thead, series("Empty private", 4))
    assert empty.status_code in (200, 201), empty.text[:300]
    empty_id = empty.json()["offering"]["id"]
    day4 = date.fromisoformat(world.in_days(4)).isoweekday() % 7
    asked = await api.post(
        f"/v1/coach/offerings/{moving_id}/move",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={"repeatWeekdays": [day4], "startDate": world.in_days(4)},
        timeout=120.0,
    )
    assert asked.status_code == 409, asked.text[:300]
    assert asked.json()["error"]["details"]["reason"] == "overlap_empty"
    moved = await api.post(
        f"/v1/coach/offerings/{moving_id}/move",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={"repeatWeekdays": [day4], "startDate": world.in_days(4), "allowOverlap": True, "removeEmpty": True},
        timeout=120.0,
    )
    assert moved.status_code == 200, moved.text[:300]
    [left] = await database.query("SELECT count(*)::int AS n FROM sessions WHERE offering_id = $1 AND status = 'scheduled'", [empty_id])
    assert left["n"] == 0
