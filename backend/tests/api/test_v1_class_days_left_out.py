from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.domains.connections.service.connections import accept_request, request_connection
from app.domains.schedule.service import overlap
from app.shared import time as ttime
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_class_days import FRI, LA, NEXT_MONDAY, THU, TUE, _alone

CHRISTMAS, NEW_YEAR = (ttime.add_days(NEXT_MONDAY, days) for days in (3, 10))


async def _open(offering_id: str) -> list[tuple[str, str]]:
    rows = await db.db.query("SELECT starts_at AS at FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    parts = [ttime.zoned_parts(row["at"], LA) for row in rows]
    return [(str(at["date"]), str(at["time"])) for at in parts]


async def _save(api: httpx.AsyncClient, phone: dict[str, str], offering_id: str, wish: dict[str, object]) -> list[tuple[str, str]]:
    done = await api.patch(f"/v1/coach/offerings/{offering_id}", headers=phone, json=wish)
    assert done.status_code == 200, done.text[:300]
    return await _open(offering_id)


@pytest.fixture
async def skipping(monkeypatch: pytest.MonkeyPatch, database: db.Db) -> tuple[dict[str, str], str]:
    monkeypatch.setattr(overlap, "holiday_on", {CHRISTMAS: "Christmas Day", NEW_YEAR: "New Year’s Day"}.get)
    teacher = await world.coach()
    made = await world.lesson(teacher, startDate=NEXT_MONDAY, repeatWeekdays=[THU], holidays="skip")
    days = [day for day, _ in await _open(made["offering"]["id"])]
    assert days[0] == ttime.add_days(NEW_YEAR, 7)
    return await on_the_phone(teacher), made["offering"]["id"]


async def test_skipped_holidays_stay_out_when_the_class_changes(api: httpx.AsyncClient, skipping: tuple[dict[str, str], str]) -> None:
    phone, offering_id = skipping
    days = [day for day, _ in await _open(offering_id)]
    assert await _save(api, phone, offering_id, {"startTime": "19:00"}) == [(day, "19:00") for day in days]
    assert await _save(api, phone, offering_id, {"endDate": days[3]}) == [(day, "19:00") for day in days[:4]]
    assert await _save(api, phone, offering_id, {"endDate": None}) == [(day, "19:00") for day in days]


async def test_a_skipped_day_that_is_added_back_takes_part_in_the_next_change(api: httpx.AsyncClient, skipping: tuple[dict[str, str], str]) -> None:
    phone, offering_id = skipping
    days = [day for day, _ in await _open(offering_id)]
    added = await api.post(f"/v1/coach/offerings/{offering_id}/dates", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"date": NEW_YEAR})
    assert added.is_success, added.text[:300]
    assert await _save(api, phone, offering_id, {"startTime": "19:00"}) == [(day, "19:00") for day in [NEW_YEAR, *days]]


async def test_a_class_on_a_single_date_runs_on_the_day_the_coach_picks(api: httpx.AsyncClient, skipping: tuple[dict[str, str], str]) -> None:
    phone, offering_id = skipping
    assert await _save(api, phone, offering_id, {"repeatWeekdays": None, "startDate": NEW_YEAR}) == [(NEW_YEAR, "18:00")]
    assert await _save(api, phone, offering_id, {"startTime": "19:00"}) == [(NEW_YEAR, "19:00")]


async def test_a_day_skipped_for_a_camp_stays_out_when_the_class_changes(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    tuesday = ttime.add_days(NEXT_MONDAY, 1)
    await world.camp(teacher, schedule={"startDate": tuesday, "endDate": tuesday, "startTime": "17:00", "endTime": "21:00"})
    made = await world.lesson(teacher, startDate=NEXT_MONDAY, repeatWeekdays=[TUE], skipEventDays=True)
    days = [day for day, _ in await _open(made["offering"]["id"])]
    assert days[0] == ttime.add_days(tuesday, 7)
    phone = await on_the_phone(teacher)
    assert await _save(api, phone, made["offering"]["id"], {"startTime": "19:00"}) == [(day, "19:00") for day in days]


async def test_a_date_that_was_moved_and_then_cancelled_does_not_come_back(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    made = await world.lesson(teacher, startDate=NEXT_MONDAY, repeatWeekdays=[THU])
    offering_id, phone = made["offering"]["id"], await on_the_phone(teacher)
    days = [day for day, _ in await _open(offering_id)]
    [first] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering_id])
    await _alone(api, teacher, first["id"], date=ttime.add_days(days[0], 1))
    gone = await api.post(f"/v1/coach/sessions/{first['id']}/cancel", headers={**phone, "Idempotency-Key": uuid4().hex}, json={})
    assert gone.is_success, gone.text[:300]
    assert await _save(api, phone, offering_id, {"startTime": "19:00"}) == [(day, "19:00") for day in days[1:]]


async def test_an_empty_date_the_coach_removed_does_not_come_back_and_invites_nobody_again(api: httpx.AsyncClient) -> None:
    teacher, maya = await world.coach(), await world.player()
    asked = await request_connection(db.db, maya, teacher["userId"], None)
    await accept_request(db.db, teacher, asked["requestId"])
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]])
    until = ttime.add_days(NEXT_MONDAY, 25)
    made = await world.lesson(
        teacher, kind="private", capacity=1, visibility="invite", forPlayerId=me["id"], startDate=NEXT_MONDAY, repeatWeekdays=[THU], endDate=until
    )
    offering_id, phone, coach = made["offering"]["id"], await on_the_phone(maya), await on_the_phone(teacher)
    [_, second, *_] = await db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE s.offering_id = $1 ORDER BY s.starts_at", [offering_id]
    )
    declined = await api.post(f"/v1/bookings/{second['id']}/decline-invite", headers={**phone, "Idempotency-Key": uuid4().hex}, json={})
    assert declined.is_success, declined.text[:300]
    removed = await api.post(f"/v1/coach/offerings/{offering_id}/remove-empty-dates", headers={**coach, "Idempotency-Key": uuid4().hex})
    assert removed.json()["removed"] == 1
    thursdays = [ttime.add_days(NEXT_MONDAY, days) for days in (3, 17, 24, 31)]
    for wish, days in (
        ({"endDate": ttime.add_days(NEXT_MONDAY, 32)}, thursdays),
        ({"repeatWeekdays": [TUE, THU]}, sorted([*thursdays, *(ttime.add_days(NEXT_MONDAY, days) for days in (1, 8, 15, 22, 29))])),
    ):
        done = await api.post(f"/v1/coach/offerings/{offering_id}/move", headers={**coach, "Idempotency-Key": uuid4().hex}, json=wish)
        assert done.status_code == 200, done.text[:300]
        assert [day for day, _ in await _open(offering_id)] == days
    invited = "SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE s.offering_id = $1 AND b.status = 'invited'"
    assert len(await db.db.query(invited, [offering_id])) == len(days)


async def test_a_class_that_is_weekly_again_has_all_its_dates(api: httpx.AsyncClient) -> None:
    teacher, ann = await world.coach(), await world.player("Ann Lee")
    made = await world.lesson(teacher, startDate=NEXT_MONDAY, repeatWeekdays=[THU])
    offering_id, coach = made["offering"]["id"], await on_the_phone(teacher)
    before = await _open(offering_id)
    [first, second, *_] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering_id])
    seat = await world.booked(ann, second["id"])
    left = await api.post(f"/v1/bookings/{seat['booking']['id']}/cancel", headers={**await on_the_phone(ann), "Idempotency-Key": uuid4().hex}, json={})
    assert left.is_success, left.text[:300]
    for repeat, days in (("once", before[:1]), ("every_week", before)):
        done = await api.patch(f"/v1/coach/sessions/{first['id']}", headers=coach, json={"repeat": repeat})
        assert done.status_code == 200, done.text[:300]
        assert await _open(offering_id) == days
    for weekday in (TUE, THU):
        await _save(api, coach, offering_id, {"repeatWeekdays": [weekday]})
    assert await _open(offering_id) == before


async def test_open_times_next_to_a_camp_stay_when_the_class_changes(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    tuesday = ttime.add_days(NEXT_MONDAY, 1)
    await world.camp(teacher, schedule={"startDate": tuesday, "endDate": tuesday, "startTime": "17:00", "endTime": "18:00"})
    made = await world.lesson(
        teacher, kind="private", capacity=1, startDate=NEXT_MONDAY, startTime="15:00", slotsPerDay=3, repeatWeekdays=[TUE], skipEventDays=True
    )
    offering_id, phone = made["offering"]["id"], await on_the_phone(teacher)
    assert (await _open(offering_id))[:3] == [(tuesday, "15:00"), (tuesday, "16:00"), (ttime.add_days(tuesday, 7), "15:00")]
    assert (await _save(api, phone, offering_id, {"startTime": "14:00"}))[:3] == [(tuesday, "14:00"), (tuesday, "15:00"), (tuesday, "16:00")]


async def test_somebody_booked_gets_the_free_day_that_has_another_time(api: httpx.AsyncClient) -> None:
    teacher, ann = await world.coach(), await world.player("Ann Lee")
    made = await world.lesson(teacher, startDate=NEXT_MONDAY, repeatWeekdays=[THU, FRI])
    offering_id, coach = made["offering"]["id"], await on_the_phone(teacher)
    [thursday, friday] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 2", [offering_id])
    await _alone(api, teacher, thursday["id"], startTime="09:00")
    seat = await world.booked(ann, friday["id"])
    done = await api.post(f"/v1/coach/offerings/{offering_id}/move", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"repeatWeekdays": [THU]})
    assert done.status_code == 200, done.text[:300]
    [mine] = await db.db.query(
        "SELECT b.status, s.starts_at AS at, s.status AS date FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1", [seat["booking"]["id"]]
    )
    at = ttime.zoned_parts(mine["at"], LA)
    assert (mine["status"], mine["date"], at["date"], at["time"]) == ("confirmed", "scheduled", ttime.add_days(NEXT_MONDAY, 3), "18:00")
    assert [day for day, _ in await _open(offering_id)] == [ttime.add_days(NEXT_MONDAY, 3 + 7 * week) for week in range(len(await _open(offering_id)))]


async def test_a_date_with_its_own_time_stays_the_only_date_of_its_day(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    until = ttime.add_days(NEXT_MONDAY, 18)
    made = await world.lesson(teacher, visibility="invite", startDate=NEXT_MONDAY, repeatWeekdays=[THU], endDate=until)
    offering_id, coach = made["offering"]["id"], await on_the_phone(teacher)
    [first] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering_id])
    await _alone(api, teacher, first["id"], startTime="09:00")
    thursdays = [ttime.add_days(NEXT_MONDAY, 3 + 7 * week) for week in range(4)]
    for wish, days in (({"durationMinutes": 90}, thursdays[:3]), ({"endDate": ttime.add_days(until, 7)}, thursdays)):
        assert await _save(api, coach, offering_id, wish) == [(day, "09:00" if day == thursdays[0] else "18:00") for day in days]
