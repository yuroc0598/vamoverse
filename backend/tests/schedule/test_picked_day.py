from __future__ import annotations

from typing import Any

from app.core import db
from app.domains.schedule.schemas import UpdateSession
from app.domains.schedule.service import session_edit as edit_svc
from app.shared import time as time_
from tests import world

CA = "America/Los_Angeles"


async def _ca_coach(database: db.Db) -> Any:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET timezone = $2, safety_status = 'verified' WHERE id = $1", [teacher["providerId"], CA])
    return teacher


async def test_new_lesson_saves_on_the_picked_day(database: db.Db) -> None:
    teacher = await _ca_coach(database)
    assert teacher["providerId"] is not None
    day = world.in_days(2)
    lesson = await world.lesson(teacher, audience="all", capacity=8, title="Picked clinic", startDate=day, startTime="18:00")
    [srow] = await db.db.query("SELECT starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    assert srow["starts_at"] == time_.zoned_to_utc(day, "18:00", CA)
    assert str(time_.zoned_parts(srow["starts_at"], CA)["date"]) == day


async def test_edited_and_moved_lessons_save_on_the_picked_day(database: db.Db) -> None:
    teacher = await _ca_coach(database)
    assert teacher["providerId"] is not None
    lesson = await world.lesson(teacher, audience="all", capacity=8, title="Shift clinic", startDate=world.in_days(2), startTime="18:00")
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    edited = await edit_svc.update_session_flow(teacher["providerId"], srow["id"], UpdateSession(start_time="19:30"))
    assert str(time_.zoned_parts(edited["session"]["startsAt"], CA)["date"]) == world.in_days(2)
    moved = await edit_svc.update_session_flow(teacher["providerId"], srow["id"], UpdateSession(date=world.in_days(5), start_time="09:00"))
    assert str(time_.zoned_parts(moved["session"]["startsAt"], CA)["date"]) == world.in_days(5)


async def test_picked_day_holds_when_clocks_change(database: db.Db) -> None:
    teacher = await _ca_coach(database)
    assert teacher["providerId"] is not None
    lesson = await world.lesson(teacher, audience="all", capacity=8, title="DST clinic", startDate=world.in_days(2), startTime="18:00")
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    spring = await edit_svc.update_session_flow(teacher["providerId"], srow["id"], UpdateSession(date="2027-03-14", start_time="01:30"))
    assert str(time_.zoned_parts(spring["session"]["startsAt"], CA)["date"]) == "2027-03-14"
    autumn = await edit_svc.update_session_flow(teacher["providerId"], srow["id"], UpdateSession(date="2027-11-07", start_time="01:30"))
    assert str(time_.zoned_parts(autumn["session"]["startsAt"], CA)["date"]) == "2027-11-07"
