from typing import Any
from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.domains.accounts.types import Actor
from app.shared import time as ttime
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.api.test_v1_class_days import LA, NEXT_MONDAY, THU, TUE

TOO_LATE = "This would end after midnight. Pick an earlier time."


async def _write(api: httpx.AsyncClient, teacher: Actor, method: str, path: str, wish: dict[str, Any]) -> httpx.Response:
    headers = {**await on_the_phone(teacher), "Idempotency-Key": uuid4().hex}
    return await api.request(method, f"/v1/coach/{path}", headers=headers, json=wish)


def _refused(answer: httpx.Response) -> bool:
    return refusal(answer)[1:] == ("invalid_input", "ends_after_midnight") and answer.json()["error"]["message"] == TOO_LATE


async def _hours(offering_id: str) -> set[tuple[str, str]]:
    rows = await db.db.query("SELECT starts_at AS s, ends_at AS e FROM sessions WHERE offering_id = $1 AND status = 'scheduled'", [offering_id])
    return {(str(ttime.zoned_parts(row["s"], LA)["time"]), str(ttime.zoned_parts(row["e"], LA)["time"])) for row in rows}


@pytest.mark.parametrize("wish", [{"startTime": "23:30"}, {"startTime": "22:30", "durationMinutes": 120}, {"durationMinutes": 480}])
async def test_a_class_is_never_changed_to_end_after_midnight(api: httpx.AsyncClient, wish: dict[str, Any]) -> None:
    teacher = await world.coach()
    made = await world.lesson(teacher, title="Late Clinic", startDate=NEXT_MONDAY, repeatWeekdays=[TUE])
    offering_id = made["offering"]["id"]
    assert _refused(await _write(api, teacher, "PATCH", f"offerings/{offering_id}", {"title": "Night Clinic", **wish}))
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering_id])
    maya = await world.player()
    await world.booked(maya, session["id"])
    for way in ("move-preview", "move"):
        assert _refused(await _write(api, teacher, "POST", f"offerings/{offering_id}/{way}", wish))
    assert await _hours(offering_id) == {("18:00", "19:00")}
    [saved] = await db.db.query("SELECT title FROM offerings WHERE id = $1", [offering_id])
    assert saved["title"] == "Late Clinic"
    assert await db.db.query("SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'session.moved'", [maya["userId"]]) == []
    done = await _write(api, teacher, "POST", f"offerings/{offering_id}/move", {"startTime": "23:00", "durationMinutes": 60})
    assert done.status_code == 200, done.text[:300]
    assert await _hours(offering_id) == {("23:00", "00:00")}


async def test_a_single_date_is_never_changed_to_end_after_midnight(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    made = await world.lesson(teacher, startDate=NEXT_MONDAY)
    offering_id = made["offering"]["id"]
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [offering_id])
    for wish in ({"startTime": "23:30"}, {"durationMinutes": 420}):
        assert _refused(await _write(api, teacher, "PATCH", f"sessions/{session['id']}", wish))
        assert _refused(await _write(api, teacher, "POST", f"sessions/{session['id']}/move", wish))
    assert await _hours(offering_id) == {("18:00", "19:00")}
    done = await _write(api, teacher, "PATCH", f"sessions/{session['id']}", {"startTime": "22:30", "durationMinutes": 90})
    assert done.status_code == 200, done.text[:300]
    assert await _hours(offering_id) == {("22:30", "00:00")}


@pytest.mark.parametrize("visibility", ["public", "invite"])
@pytest.mark.parametrize("own,wish", [({"durationMinutes": 180}, {"startTime": "22:00"}), ({"startTime": "22:30"}, {"durationMinutes": 120})])
async def test_a_date_with_its_own_hours_never_ends_after_midnight_either(
    api: httpx.AsyncClient, own: dict[str, Any], wish: dict[str, Any], visibility: str
) -> None:
    teacher = await world.coach()
    made = await world.lesson(teacher, visibility=visibility, startDate=NEXT_MONDAY, repeatWeekdays=[TUE])
    offering_id = made["offering"]["id"]
    [second] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at OFFSET 1 LIMIT 1", [offering_id])
    alone = await _write(api, teacher, "PATCH", f"sessions/{second['id']}", own)
    assert alone.status_code == 200, alone.text[:300]
    hours = await _hours(offering_id)
    assert len(hours) == 2
    assert _refused(await _write(api, teacher, "PATCH", f"offerings/{offering_id}", wish))
    assert await _hours(offering_id) == hours


async def test_the_last_of_several_times_a_day_ends_by_midnight(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    wish = {"kind": "private", "title": "Private lesson", "capacity": 1, "priceCents": 0, "startDate": NEXT_MONDAY, "durationMinutes": 60, "slotsPerDay": 3}
    assert _refused(await _write(api, teacher, "POST", "offerings", {**wish, "startTime": "21:30"}))
    made = await _write(api, teacher, "POST", "offerings", {**wish, "startTime": "20:30"})
    assert made.status_code == 201, made.text[:300]
    offering_id = made.json()["offering"]["id"]
    assert _refused(await _write(api, teacher, "PATCH", f"offerings/{offering_id}", {"slotsPerDay": 4}))
    assert await _hours(offering_id) == {("20:30", "21:30"), ("21:30", "22:30"), ("22:30", "23:30")}


async def test_a_class_that_ended_later_before_can_still_be_edited_and_moved_earlier(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    made = await world.lesson(teacher, startDate=NEXT_MONDAY, repeatWeekdays=[TUE])
    offering_id = made["offering"]["id"]
    await db.db.query("UPDATE offerings SET start_time = '23:30' WHERE id = $1", [offering_id])
    later = "starts_at + interval '5 hours 30 minutes', ends_at = ends_at + interval '5 hours 30 minutes'"
    await db.db.query(f"UPDATE sessions SET starts_at = {later} WHERE offering_id = $1", [offering_id])
    for wish in ({"title": "Late Clinic"}, {"endDate": ttime.add_days(NEXT_MONDAY, 30)}):
        done = await _write(api, teacher, "PATCH", f"offerings/{offering_id}", wish)
        assert done.status_code == 200, done.text[:300]
    assert _refused(await _write(api, teacher, "PATCH", f"offerings/{offering_id}", {"repeatWeekdays": [THU]}))
    done = await _write(api, teacher, "PATCH", f"offerings/{offering_id}", {"repeatWeekdays": [THU], "startTime": "20:00"})
    assert done.status_code == 200, done.text[:300]
    assert await _hours(offering_id) == {("20:00", "21:00")}
