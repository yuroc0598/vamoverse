from datetime import date, timedelta
from typing import Any
from uuid import uuid4

import httpx
import pytest

from app.core import clock, db
from app.domains.students.service.my_coaches import join_coach
from app.shared import time as ttime
from tests import world
from tests.api.people import on_the_phone

LA = "America/Los_Angeles"
SUN, MON, TUE, WED, THU, FRI, SAT = range(7)
NEXT_MONDAY = (date.fromisoformat(world.in_days(7)) - timedelta(days=(world.weekday_in(7) + 6) % 7)).isoformat()


async def _class(teacher: Any, days: list[int]) -> tuple[str, list[str]]:
    made = await world.lesson(teacher, title="Clinic", capacity=4, startDate=NEXT_MONDAY, repeatWeekdays=days)
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [made["offering"]["id"]])
    return made["offering"]["id"], [row["id"] for row in rows]


async def _move(api: httpx.AsyncClient, teacher: Any, offering_id: str, wish: dict[str, Any]) -> tuple[Any, Any]:
    phone = await on_the_phone(teacher)
    shown = await api.post(f"/v1/coach/offerings/{offering_id}/move-preview", headers=phone, json=wish)
    assert shown.status_code == 200, shown.text[:300]
    done = await api.post(f"/v1/coach/offerings/{offering_id}/move", headers={**phone, "Idempotency-Key": uuid4().hex}, json=wish)
    assert done.status_code == 200, done.text[:300]
    return shown.json(), done.json()


async def _alone(api: httpx.AsyncClient, teacher: Any, session_id: str, **wish: str) -> None:
    phone = await on_the_phone(teacher)
    asked = {"wish": {"sessionId": session_id, **wish}}
    shown = await api.post("/v1/coach/move-preview", headers=phone, json=asked)
    now = {**asked, "version": shown.json()["version"], "reasonKey": "court_availability"}
    done = await api.post("/v1/coach/move-now", headers={**phone, "Idempotency-Key": uuid4().hex}, json=now)
    assert done.status_code == 200, done.text[:300]
    await db.db.query("DELETE FROM notifications")


async def _nobody_left(api: httpx.AsyncClient, name: str, session_id: str) -> None:
    person = await world.player(name)
    booked = await world.booked(person, session_id)
    phone = await on_the_phone(person)
    gone = await api.post(f"/v1/bookings/{booked['booking']['id']}/cancel", headers={**phone, "Idempotency-Key": uuid4().hex}, json={})
    assert gone.is_success, gone.text[:300]
    await db.db.query("DELETE FROM notifications")


async def _open_dates(offering_id: str) -> list[tuple[int, str]]:
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at LIMIT 3", [offering_id])
    return [(day, time) for day, time, _ in await _where([row["id"] for row in rows])]


async def _where(sessions: list[str]) -> list[tuple[int, str, str]]:
    rows = {row["id"]: row for row in await db.db.query("SELECT id, starts_at AS at, status FROM sessions WHERE id = ANY($1)", [sessions])}
    parts = [(ttime.zoned_parts(rows[session]["at"], LA), rows[session]["status"]) for session in sessions]
    return [(ttime.weekday_of(str(at["date"])), str(at["time"]), status) for at, status in parts]


async def _told() -> set[str]:
    return {row["user_id"] for row in await db.db.query("SELECT user_id FROM notifications WHERE kind IN ('session.moved', 'session.cancelled')")}


@pytest.mark.parametrize(
    "days,wish,after,told",
    [
        ([TUE, THU], {"repeatWeekdays": [THU]}, [(TUE, "18:00", "cancelled"), (THU, "18:00", "scheduled")], "Ann"),
        ([TUE, THU], {"repeatWeekdays": [THU, SAT]}, [(SAT, "18:00", "scheduled"), (THU, "18:00", "scheduled")], "Ann"),
        ([THU], {"repeatWeekdays": [TUE, THU]}, [(THU, "18:00", "scheduled")], ""),
        ([TUE, SUN], {"startTime": "19:00"}, [(TUE, "19:00", "scheduled"), (SUN, "19:00", "scheduled")], "Ann Bob"),
        (
            [MON, WED, FRI],
            {"repeatWeekdays": [WED, FRI]},
            [(MON, "18:00", "cancelled"), (WED, "18:00", "scheduled"), (FRI, "18:00", "scheduled")],
            "Ann",
        ),
    ],
    ids=["the first day goes", "another first day", "a day more before it", "a Sunday and a new time", "the first of three goes"],
)
async def test_people_keep_their_day_when_the_class_keeps_it(api: httpx.AsyncClient, days: list[int], wish: dict, after: list[tuple], told: str) -> None:
    teacher = await world.coach()
    offering_id, sessions = await _class(teacher, days)
    sessions = sessions[: len(days)]
    people = {name: await world.player(name) for name in ("Ann", "Bob", "Cal")[: len(days)]}
    for person, session in zip(people.values(), sessions, strict=True):
        await world.booked(person, session)
    await _move(api, teacher, offering_id, wish)
    assert await _where(sessions) == after
    assert await _told() == {people[name]["userId"] for name in told.split()}


async def test_a_new_day_leaves_all_weeks_of_the_old_day_alone_and_opens_its_own_dates(api: httpx.AsyncClient) -> None:
    teacher, ann = await world.coach(), await world.player("Ann")
    offering_id, thursdays = await _class(teacher, [THU])
    before = await db.db.query("SELECT id, starts_at, ends_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering_id])
    for session in thursdays[:3]:
        await world.booked(ann, session)
    await _move(api, teacher, offering_id, {"repeatWeekdays": [TUE, THU]})
    rows = await db.db.query("SELECT id, starts_at, ends_at FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    assert [row for row in rows if row["id"] in thursdays[:3]] == before[:3]
    assert {day for day, _, _ in await _where([row["id"] for row in rows])} == {TUE, THU}
    assert await _told() == set()


async def test_a_weekly_private_lesson_keeps_its_day_and_the_player_is_invited_to_the_new_one(api: httpx.AsyncClient) -> None:
    teacher, ann = await world.coach(), await world.player("Ann")
    [invite] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [ann["userId"]])
    await join_coach(ann, invite["code"], mine["id"])
    made = await world.lesson(teacher, kind="private", title="Lesson", capacity=1, startDate=NEXT_MONDAY, repeatWeekdays=[THU], forPlayerId=mine["id"])
    offering_id = made["offering"]["id"]
    thursdays = [row["id"] for row in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering_id])]
    await _move(api, teacher, offering_id, {"repeatWeekdays": [TUE, THU]})
    assert set(await _where(thursdays)) == {(THU, "18:00", "scheduled")}
    rows = await db.db.query(
        "SELECT s.id FROM sessions s JOIN bookings b ON b.session_id = s.id AND b.status = 'invited' WHERE s.offering_id = $1", [offering_id]
    )
    assert {day for day, _, _ in await _where([row["id"] for row in rows])} == {TUE, THU}


async def test_a_date_whose_only_player_cancelled_gives_way_and_never_stands_twice(api: httpx.AsyncClient) -> None:
    teacher, ann = await world.coach(), await world.player("Ann")
    offering_id, [tuesday, thursday, *_] = await _class(teacher, [TUE, THU])
    await world.booked(ann, tuesday)
    await _nobody_left(api, "Bob", thursday)
    shown, _ = await _move(api, teacher, offering_id, {"repeatWeekdays": [THU]})
    assert shown["changeText"].startswith("Tue, ") and " → Thu, " in shown["changeText"]
    assert await _where([tuesday, thursday]) == [(THU, "18:00", "scheduled"), (THU, "18:00", "cancelled")]
    assert await _open_dates(offering_id) == [(THU, "18:00")] * 3
    offering_id, [first, *_] = await _class(teacher, [MON])
    await _nobody_left(api, "Cal", first)
    await _move(api, teacher, offering_id, {"startTime": "19:00"})
    assert await _open_dates(offering_id) == [(MON, "19:00")] * 3


@pytest.mark.parametrize("booked", [True, False], ids=["Ann is booked", "nobody is booked"])
@pytest.mark.parametrize(
    "days,alone,wish,after",
    [
        ([THU], {"startTime": "09:00"}, {"repeatWeekdays": [TUE, THU]}, (THU, "09:00", "scheduled")),
        ([THU], {"date": WED}, {"repeatWeekdays": [TUE, THU]}, (WED, "18:00", "scheduled")),
        ([TUE], {"date": WED}, {"startTime": "19:00"}, (WED, "19:00", "scheduled")),
        ([TUE], {"date": WED}, {"durationMinutes": 90}, (WED, "18:00", "scheduled")),
    ],
    ids=["another time", "another day", "another day and a new time", "another day and a new length"],
)
async def test_a_date_the_coach_changed_alone_stays(
    api: httpx.AsyncClient, days: list[int], alone: dict[str, Any], wish: dict, after: tuple, booked: bool
) -> None:
    teacher, ann = await world.coach(), await world.player("Ann")
    offering_id, [first, *_] = await _class(teacher, days)
    if booked:
        await world.booked(ann, first)
    on = {"date": ttime.add_days(NEXT_MONDAY, alone["date"] - MON)} if "date" in alone else alone
    await _alone(api, teacher, first, **on)
    if booked:
        await _move(api, teacher, offering_id, wish)
    else:
        done = await api.patch(f"/v1/coach/offerings/{offering_id}", headers=await on_the_phone(teacher), json=wish)
        assert done.status_code == 200, done.text[:300]
    assert await _where([first]) == [after]
    home = await db.db.query(
        "SELECT 1 FROM sessions WHERE offering_id = $1 AND id <> $2 AND starts_at < $3::date + interval '8 days'", [offering_id, first, NEXT_MONDAY]
    )
    assert len(home) == (1 if days == [THU] else 0)
    assert await _told() == ({ann["userId"]} if booked and "repeatWeekdays" not in wish else set())


async def test_a_date_with_its_own_time_goes_with_its_day_and_the_message_names_that_time(api: httpx.AsyncClient) -> None:
    teacher, ann = await world.coach(), await world.player("Ann")
    offering_id, [first, second, *_] = await _class(teacher, [THU])
    await world.booked(ann, first)
    await world.booked(ann, second)
    await _alone(api, teacher, first, startTime="09:00")
    await _move(api, teacher, offering_id, {"repeatWeekdays": [TUE]})
    assert await _where([first, second]) == [(TUE, "09:00", "scheduled"), (TUE, "18:00", "scheduled")]
    [told] = await db.db.query("SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'session.moved'", [ann["userId"]])
    days = [date.fromisoformat(ttime.add_days(NEXT_MONDAY, days)) for days in (1, 8)]
    assert told["title"].endswith("are now on Tuesdays at 6 PM.")
    assert told["body"].startswith(f"New dates: Tue, {days[0]:%b} {days[0].day}, 9:00 AM and Tue, {days[1]:%b} {days[1].day}, 6:00 PM. ")


async def test_a_weekly_class_that_becomes_a_single_date_names_that_date(api: httpx.AsyncClient) -> None:
    teacher, ann, bob = await world.coach("Alex Rivera"), await world.player("Ann"), await world.player("Bob")
    offering_id, mondays = await _class(teacher, [MON])
    await world.booked(ann, mondays[0])
    await world.booked(bob, mondays[1])
    _, done = await _move(api, teacher, offering_id, {"repeatWeekdays": None})
    assert await _where(mondays[:2]) == [(MON, "18:00", "scheduled"), (MON, "18:00", "cancelled")]
    [told] = await db.db.query("SELECT user_id, title, body FROM notifications WHERE kind IN ('session.moved', 'session.cancelled')")
    days = [date.fromisoformat(ttime.add_days(NEXT_MONDAY, days)) for days in (0, 7)]
    assert told == {
        "user_id": bob["userId"],
        "title": f"Your group lessons with Alex Rivera moved to Mon, {days[0]:%b} {days[0].day}, 6:00 PM.",
        "body": f"Mon, {days[1]:%b} {days[1].day} is cancelled.",
    }
    assert done["message"] == "Saved. Bob was told."


async def test_a_class_of_today_keeps_its_time_when_the_new_one_has_passed(api: httpx.AsyncClient) -> None:
    teacher, ann = await world.coach(), await world.player("Ann")
    offering_id, [first, *_] = await _class(teacher, [MON])
    await world.booked(ann, first)
    clock.pin(ttime.zoned_to_utc(NEXT_MONDAY, "12:00", LA))
    _, done = await _move(api, teacher, offering_id, {"startTime": "10:00"})
    assert done["notice"] == "Today’s lesson stays at 6:00 PM because 10:00 AM has already passed."
    assert (await _where([first]), await _told()) == ([(MON, "18:00", "scheduled")], set())


async def test_the_usual_date_and_a_date_that_was_moved_onto_its_day_both_stay(api: httpx.AsyncClient) -> None:
    teacher, ann, bob = await world.coach(), await world.player("Ann"), await world.player("Bob")
    offering_id, sessions = await _class(teacher, [TUE, THU])
    await world.booked(ann, sessions[0])
    for week in (0, 1):
        await _alone(api, teacher, sessions[2 * week + 1], date=ttime.add_days(NEXT_MONDAY, 7 * week + 1), startTime="11:30")
    both = [(TUE, "18:00", "scheduled"), (TUE, "11:30", "scheduled")] * 2
    await _move(api, teacher, offering_id, {"repeatWeekdays": [TUE, THU, SAT]})
    assert (await _where(sessions[:4]), await _told()) == (both, set())
    await world.booked(bob, sessions[1])
    shown, done = await _move(api, teacher, offering_id, {"startTime": "19:00"})
    assert await _where(sessions[:2]) == [(TUE, "19:00", "scheduled"), (TUE, "11:30", "scheduled")]
    assert ([who["name"] for who in shown["affected"]], await _told()) == (["Ann"], {ann["userId"]})
    day = date.fromisoformat(ttime.add_days(NEXT_MONDAY, 1))
    assert done["notice"] == f"{day:%b} {day.day} stays at 11:30 AM because 7:00 PM is already taken that day."


async def test_open_dates_keep_their_page_when_the_class_changes(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    offering_id, thursdays = await _class(teacher, [THU])
    phone = await on_the_phone(teacher)
    for wish in ({"startTime": "19:00"}, {"repeatWeekdays": [TUE, THU]}):
        done = await api.patch(f"/v1/coach/offerings/{offering_id}", headers=phone, json=wish)
        assert done.status_code == 200, done.text[:300]
        assert set(await _where(thursdays)) == {(THU, "19:00", "scheduled")}


async def test_single_dates_take_the_new_time_and_stay_on_their_day(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    made = await world.lesson(teacher, title="Clinic", capacity=4, startDate=NEXT_MONDAY)
    offering_id, phone = made["offering"]["id"], await on_the_phone(teacher)
    for days in (2, 4):
        wish = {"date": ttime.add_days(NEXT_MONDAY, days)}
        added = await api.post(f"/v1/coach/offerings/{offering_id}/dates", headers={**phone, "Idempotency-Key": uuid4().hex}, json=wish)
        assert added.is_success, added.text[:300]
    sessions = [row["id"] for row in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering_id])]
    ann = await world.player("Ann")
    for person, session in zip((ann, await world.player("Bob"), ann), sessions, strict=True):
        await world.booked(person, session)
    await _move(api, teacher, offering_id, {"startTime": "19:00"})
    assert await _where(sessions) == [(day, "19:00", "scheduled") for day in (MON, WED, FRI)]
    [told] = await db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'session.moved'", [ann["userId"]])
    assert told["body"].startswith(f"New dates: {ttime.dates_list([ttime.add_days(NEXT_MONDAY, days) + 'T20:00:00Z' for days in (0, 4)], LA)}. ")
    refused = await api.post(
        f"/v1/coach/offerings/{offering_id}/move", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"startDate": ttime.add_days(NEXT_MONDAY, -21)}
    )
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (400, "no_upcoming_dates")
    assert await _where(sessions) == [(day, "19:00", "scheduled") for day in (MON, WED, FRI)]


async def test_a_date_somebody_cancelled_is_skipped_too_when_a_camp_is_on_that_day(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    offering_id, mondays = await _class(teacher, [MON])
    await _nobody_left(api, "Bob", mondays[0])
    hours = {"startDate": NEXT_MONDAY, "endDate": NEXT_MONDAY, "startTime": "19:00", "endTime": "21:00"}
    await world.camp(teacher, schedule=hours)
    phone = await on_the_phone(teacher)
    asked = await api.patch(f"/v1/coach/offerings/{offering_id}", headers=phone, json={"startTime": "19:00"})
    assert (asked.status_code, asked.json()["error"]["details"]["reason"]) == (409, "overlap_event")
    done = await api.patch(f"/v1/coach/offerings/{offering_id}", headers=phone, json={"startTime": "19:00", "skipEventDays": True})
    assert done.status_code == 200, done.text[:300]
    assert await _where(mondays[:2]) == [(MON, "19:00", "cancelled"), (MON, "19:00", "scheduled")]
