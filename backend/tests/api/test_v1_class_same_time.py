from typing import Any
from uuid import uuid4

import httpx

from app.core import db
from app.domains.accounts.types import Actor
from app.shared import time as ttime
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.api.test_v1_class_days import NEXT_MONDAY, THU, TUE


async def _weekly(teacher: Actor, title: str, weekday: int) -> tuple[str, list[str]]:
    made = await world.lesson(teacher, title=title, capacity=4, startDate=NEXT_MONDAY, repeatWeekdays=[weekday])
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [made["offering"]["id"]])
    return made["offering"]["id"], [row["id"] for row in rows]


async def _status(sessions: list[str]) -> set[str]:
    return {row["status"] for row in await db.db.query("SELECT status FROM sessions WHERE id = ANY($1)", [sessions])}


async def _still_booked(person: Actor, seat: Any) -> bool:
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [seat["booking"]["id"]])
    told = await db.db.query("SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'session.cancelled'", [person["userId"]])
    return row["status"] == "confirmed" and not told


async def _write(api: httpx.AsyncClient, teacher: Actor, method: str, path: str, wish: dict[str, Any]) -> httpx.Response:
    headers = {**await on_the_phone(teacher), "Idempotency-Key": uuid4().hex}
    return await api.request(method, f"/v1/coach/{path}", headers=headers, json=wish)


async def test_a_moving_class_never_cancels_a_booked_date_of_another_class(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    evening, thursdays = await _weekly(teacher, "Evening Clinic", THU)
    _, tuesdays = await _weekly(teacher, "Doubles Night", TUE)
    zoe = await world.player("Zoe Patel")
    await world.booked(await world.player("Ann Lee"), thursdays[0])
    seat = await world.booked(zoe, tuesdays[1])
    move = {"repeatWeekdays": [TUE]}
    for answer in ({}, {"allowOverlap": True, "removeEmpty": True}):
        for way in ("move-preview", "move"):
            asked = await _write(api, teacher, "POST", f"offerings/{evening}/{way}", {**move, **answer})
            assert refusal(asked) == (409, "conflict", "overlap_booked")
            assert asked.json()["error"]["details"]["sessionId"] == tuesdays[1]
            assert asked.json()["error"]["message"].startswith("You already have Doubles Night with Zoe Patel at 6:00 – 7:00 PM on Tue, ")
    done = await _write(api, teacher, "POST", f"offerings/{evening}/move", {**move, "allowOverlap": True})
    assert done.status_code == 200, done.text[:300]
    assert await _status(tuesdays) == {"scheduled"}
    assert await _still_booked(zoe, seat)


async def test_every_open_date_in_the_way_is_named_before_it_is_removed(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    evening, thursdays = await _weekly(teacher, "Evening Clinic", THU)
    _, tuesdays = await _weekly(teacher, "Doubles Night", TUE)
    await world.booked(await world.player("Ann Lee"), thursdays[0])
    move = {"repeatWeekdays": [TUE]}
    asked = await _write(api, teacher, "POST", f"offerings/{evening}/move", move)
    assert refusal(asked) == (409, "conflict", "overlap_empty")
    assert asked.json()["error"]["details"]["emptySessionIds"] == tuesdays
    assert asked.json()["error"]["message"].startswith(f"You already have {len(tuesdays)} open times at 6:00 – 7:00 PM on Tuesdays (from ")
    done = await _write(api, teacher, "POST", f"offerings/{evening}/move", {**move, "allowOverlap": True, "removeEmpty": True})
    assert done.status_code == 200, done.text[:300]
    assert await _status(tuesdays) == {"cancelled"}
    assert await _status(thursdays[:1]) == {"scheduled"}


async def test_somebody_who_books_while_the_question_is_open_keeps_the_spot(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    _, tuesdays = await _weekly(teacher, "Doubles Night", TUE)
    wish = {
        "kind": "group",
        "title": "Evening Clinic",
        "capacity": 4,
        "priceCents": 0,
        "startDate": NEXT_MONDAY,
        "startTime": "18:00",
        "durationMinutes": 60,
        "repeatWeekdays": [TUE],
        "holidays": "keep",
    }
    assert refusal(await _write(api, teacher, "POST", "offerings", wish)) == (409, "conflict", "overlap_empty")
    zoe = await world.player("Zoe Patel")
    seat = await world.booked(zoe, tuesdays[1])
    removed = await _write(api, teacher, "POST", "offerings", {**wish, "allowOverlap": True, "removeEmpty": True})
    assert refusal(removed) == (409, "conflict", "clash")
    assert await _status(tuesdays) == {"scheduled"}
    made = await _write(api, teacher, "POST", "offerings", {**wish, "allowOverlap": True})
    assert made.status_code == 201, made.text[:300]
    assert await _status(tuesdays) == {"scheduled"}
    assert await _still_booked(zoe, seat)


async def test_a_class_nobody_booked_moves_next_to_a_booking_after_a_yes(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    morning, _ = await _weekly(teacher, "Morning Clinic", THU)
    _, tuesdays = await _weekly(teacher, "Doubles Night", TUE)
    zoe = await world.player("Zoe Patel")
    seat = await world.booked(zoe, tuesdays[1])
    move = {"repeatWeekdays": [TUE]}
    assert refusal(await _write(api, teacher, "PATCH", f"offerings/{morning}", move)) == (409, "conflict", "overlap_booked")
    done = await _write(api, teacher, "PATCH", f"offerings/{morning}", {**move, "allowOverlap": True})
    assert done.status_code == 200, done.text[:300]
    assert done.json()["offering"]["repeatWeekdays"] == [TUE]
    assert await _still_booked(zoe, seat)


async def test_single_dates_follow_the_same_answers(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    morning, thursdays = await _weekly(teacher, "Morning Clinic", THU)
    _, tuesdays = await _weekly(teacher, "Doubles Night", TUE)
    zoe = await world.player("Zoe Patel")
    seat = await world.booked(zoe, tuesdays[0])
    day = {"date": ttime.add_days(NEXT_MONDAY, 1)}
    for method, path in (("POST", f"offerings/{morning}/dates"), ("PATCH", f"sessions/{thursdays[0]}")):
        for answer in ({}, {"allowOverlap": True, "removeEmpty": True}):
            assert refusal(await _write(api, teacher, method, path, {**day, **answer})) == (409, "conflict", "overlap_booked")
        assert await _status(tuesdays) == {"scheduled"}
        done = await _write(api, teacher, method, path, {**day, "allowOverlap": True})
        assert done.is_success, done.text[:300]
        await db.db.query("DELETE FROM sessions WHERE offering_id = $1 AND id <> ALL($2)", [morning, thursdays])
    assert await _still_booked(zoe, seat)
