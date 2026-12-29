import httpx

from app.core import db
from app.domains.students.service.my_coaches import join_coach
from app.shared import time as ttime
from tests import world
from tests.api.test_v1_class_days import FRI, LA, NEXT_MONDAY, SUN, THU, TUE, _class, _move, _told

NOTHING = {"affected": [], "paidByCard": [], "changeText": None, "text": ""}


def _day(days: int) -> str:
    return ttime.format_date_time(ttime.zoned_to_utc(ttime.add_days(NEXT_MONDAY, days), "18:00", LA), LA, {"hour": None, "minute": None})


async def test_the_question_names_those_who_are_told_and_the_date_that_moves(api: httpx.AsyncClient) -> None:
    teacher, ann, bob = await world.coach(), await world.player("Ann"), await world.player("Bob")
    offering_id, [thursday, *_] = await _class(teacher, [THU])
    await world.booked(ann, thursday)
    shown, _ = await _move(api, teacher, offering_id, {"repeatWeekdays": [TUE, THU]})
    assert shown == NOTHING
    teacher = await world.coach("Sam Okafor")
    offering_id, [tuesday, thursday, *_] = await _class(teacher, [TUE, THU])
    await world.booked(ann, tuesday)
    await world.booked(bob, thursday)
    shown, _ = await _move(api, teacher, offering_id, {"repeatWeekdays": [THU]})
    assert (shown["text"], [who["name"] for who in shown["affected"]]) == (f"{_day(1)} can’t move, so it’s cancelled and everyone booked is told.", ["Ann"])
    shown, done = await _move(api, teacher, offering_id, {"startTime": "19:00"})
    assert shown["text"] == "Thu 6 PM → 7 PM. Bob will be told. They can cancel free until it starts."
    assert done["message"] == "Saved. Bob was told about the new time."
    _, done = await _move(api, teacher, offering_id, {"repeatWeekdays": [THU, FRI], "locationName": "Rally Park"})
    assert done["message"] == "Saved. Bob was told."


async def test_the_question_names_a_date_that_changes_also_when_an_open_date_comes_first(api: httpx.AsyncClient) -> None:
    teacher, ann = await world.coach(), await world.player("Ann")
    offering_id, sundays = await _class(teacher, [SUN])
    wish = {"repeatWeekdays": [SUN, FRI], "startTime": "08:00"}
    glimpse, _ = await _move(api, teacher, offering_id, {"startTime": "17:00"})
    assert (glimpse["changeText"], glimpse["text"]) == ("Sun 6 PM → 5 PM", "Sun 6 PM → 5 PM. No one is booked, so no one needs to be told.")
    await world.booked(ann, sundays[1])
    shown, _ = await _move(api, teacher, offering_id, wish)
    assert shown["text"] == "Sun 5 PM → 8 AM. Ann will be told. They can cancel free until it starts."


async def test_without_bookings_the_question_names_the_new_day_only_when_the_date_moves_there(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    offering_id, _ = await _class(teacher, [TUE, THU])
    nobody = "No one is booked, so no one needs to be told."
    shown, _ = await _move(api, teacher, offering_id, {"repeatWeekdays": [THU]})
    assert (shown["changeText"], shown["text"]) == (None, nobody)
    shown, _ = await _move(api, teacher, offering_id, {"repeatWeekdays": [FRI]})
    assert shown["text"] == f"{_day(3)} 6 PM → {_day(4)} 6 PM. {nobody}"


async def test_a_new_day_of_a_private_lesson_is_an_invite_and_no_question(api: httpx.AsyncClient) -> None:
    teacher, ann = await world.coach(), await world.player("Ann")
    [invite] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [ann["userId"]])
    await join_coach(ann, invite["code"], mine["id"])
    made = await world.lesson(teacher, kind="private", title="Lesson", capacity=1, startDate=NEXT_MONDAY, repeatWeekdays=[THU], forPlayerId=mine["id"])
    await db.db.query("DELETE FROM notifications")
    shown, done = await _move(api, teacher, made["offering"]["id"], {"repeatWeekdays": [TUE, THU]})
    assert (shown, await _told(), done["message"]) == (NOTHING, set(), "Saved. Ann was told.")
    [told] = await db.db.query("SELECT kind FROM notifications WHERE user_id = $1", [ann["userId"]])
    assert told["kind"] == "booking.invited"
