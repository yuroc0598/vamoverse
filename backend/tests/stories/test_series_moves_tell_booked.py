from datetime import date, timedelta

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money, people


def _weekday_on(target: int) -> str:
    day = date.fromisoformat(world.today()) + timedelta(days=8)
    while day.isoweekday() % 7 != target % 7:
        day += timedelta(days=1)
    return day.isoformat()


async def _series(teacher: dict, methods: list[str] | None = None, **changes) -> dict:
    start = _weekday_on(3)
    return await world.lesson(
        teacher,
        kind="group",
        title="Clinic",
        capacity=6,
        priceCents=3000,
        methods=methods or ["cash"],
        startDate=start,
        startTime="17:00",
        repeatWeekdays=[3],
        endDate=(date.fromisoformat(start) + timedelta(days=21)).isoformat(),
        **changes,
    )


async def _told(person: dict, *kinds: str) -> list[dict]:
    out = []
    for kind in kinds:
        out += await money.notes(person["userId"], kind)
    return out


async def test_new_days_move_booked_lessons_with_one_notice(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Coach Alex")
    made = await _series(teacher)
    ids = await people.session_ids(made["offering"]["id"])
    maya = await world.player("Maya Chen")
    await people.book(api, maya, ids[0], method="cash")
    await people.book(api, maya, ids[1], method="cash")
    moved = await api.post(f"/v1/coach/offerings/{made['offering']['id']}/move", headers=coach, json={"repeatWeekdays": [4], "startTime": "18:00"})
    assert moved.status_code == 200, moved.text[:300]
    for sid in ids[:2]:
        [row] = await _db.db.query("SELECT status, to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS at FROM sessions WHERE id = $1", [sid])
        assert (row["status"], row["at"]) == ("scheduled", "18:00")
    told = await _told(maya, "session.moved")
    assert len(told) == 1
    assert told[0]["title"].startswith("Your group lessons with Coach Alex are now on Thursdays at 6 PM.")
    booked = await _db.db.query("SELECT 1 FROM bookings WHERE session_id = ANY($1) AND status = 'confirmed'", [ids[:2]])
    assert len(booked) == 2


async def test_dropped_day_cancels_its_lesson_with_one_notice(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Coach Alex")
    start = _weekday_on(3)
    made = await world.lesson(
        teacher,
        kind="group",
        title="Clinic",
        capacity=6,
        priceCents=3000,
        methods=["cash"],
        startDate=start,
        startTime="17:00",
        repeatWeekdays=[3, 4],
        endDate=world.in_days(30),
    )
    ids = await people.session_ids(made["offering"]["id"])
    maya = await world.player("Maya Chen")
    await people.book(api, maya, ids[0], method="cash")
    await people.book(api, maya, ids[1], method="cash")
    moved = await api.post(f"/v1/coach/offerings/{made['offering']['id']}/move", headers=coach, json={"repeatWeekdays": [3]})
    assert moved.status_code == 200, moved.text[:300]
    [first] = await _db.db.query("SELECT status FROM sessions WHERE id = $1", [ids[0]])
    [second] = await _db.db.query("SELECT status FROM sessions WHERE id = $1", [ids[1]])
    assert (first["status"], second["status"]) == ("scheduled", "cancelled")
    told = await _told(maya, "session.moved", "session.cancelled")
    assert len(told) == 1
    assert "is cancelled." in told[0]["body"]


async def test_earlier_end_cancels_later_lessons_with_one_notice(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Coach Alex")
    made = await _series(teacher)
    ids = await people.session_ids(made["offering"]["id"])
    maya = await world.player("Maya Chen")
    for sid in ids[1:4]:
        await people.book(api, maya, sid, method="cash")
    [head] = await _db.db.query("SELECT ((starts_at AT TIME ZONE 'America/Los_Angeles'))::date AS d FROM sessions WHERE id = $1", [ids[0]])
    updated = await api.patch(f"/v1/coach/offerings/{made['offering']['id']}", headers=coach, json={"endDate": str(head["d"])})
    assert updated.status_code == 200, updated.text[:300]
    for sid in ids[1:4]:
        [row] = await _db.db.query("SELECT status FROM sessions WHERE id = $1", [sid])
        assert row["status"] == "cancelled"
    told = await _told(maya, "session.cancelled")
    assert len(told) == 1
    assert told[0]["title"].endswith("The 3 lessons after that are cancelled.")
    invited = await _db.db.query("SELECT 1 FROM bookings WHERE offering_id = $1 AND status = 'invited'", [made["offering"]["id"]])
    assert invited == []


async def test_new_place_tells_each_family_once(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Coach Alex")
    made = await _series(teacher)
    ids = await people.session_ids(made["offering"]["id"])
    maya = await world.player("Maya Chen")
    await people.book(api, maya, ids[0], method="cash")
    await people.book(api, maya, ids[1], method="cash")
    updated = await api.patch(f"/v1/coach/offerings/{made['offering']['id']}", headers=coach, json={"locationName": "Riverside Courts"})
    assert updated.status_code == 200, updated.text[:300]
    told = await _told(maya, "session.moved")
    assert len(told) == 1
    assert told[0]["title"] == "Your group lessons with Coach Alex are now at Riverside Courts."


async def test_longer_lesson_tells_the_new_length(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Coach Alex")
    made = await _series(teacher)
    ids = await people.session_ids(made["offering"]["id"])
    maya = await world.player("Maya Chen")
    await people.book(api, maya, ids[0], method="cash")
    moved = await api.post(f"/v1/coach/offerings/{made['offering']['id']}/move", headers=coach, json={"durationMinutes": 90})
    assert moved.status_code == 200, moved.text[:300]
    told = await _told(maya, "session.moved")
    assert len(told) == 1
    assert "Each lesson is now 90 minutes." in told[0]["body"]


async def test_dropped_venmo_tells_only_unpaid_venmo_families(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Coach Alex")
    await people.pay_methods(api, coach)
    made = await _series(teacher, methods=["cash", "venmo"])
    ids = await people.session_ids(made["offering"]["id"])
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    await people.book(api, maya, ids[0], method="venmo")
    await people.book(api, maya, ids[1], method="venmo")
    await people.book(api, sam, ids[0], method="cash")
    updated = await api.patch(f"/v1/coach/offerings/{made['offering']['id']}", headers=coach, json={"methods": ["cash"]})
    assert updated.status_code == 200, updated.text[:300]
    told = await _told(maya, "session.moved")
    assert [(row["title"], row["body"]) for row in told] == [("Clinic: new ways to pay", "Coach no longer takes Venmo, so pay in cash.")]
    assert await _told(sam, "session.moved") == []


async def test_coach_adds_junior_to_every_week_with_one_alert(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Coach Alex")
    made = await _series(teacher, audience="juniors")
    ids = await people.session_ids(made["offering"]["id"])
    dave = await world.player("Dave Kim")
    [leo] = await people.kids(dave, ("Leo Kim",), "green_ball")
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(dave), json={"code": code["code"], "playerId": leo["id"]})
    assert joined.status_code in (200, 201), joined.text[:300]
    added = await api.post(f"/v1/coach/sessions/{ids[0]}/players", headers=coach, json={"playerId": leo["id"], "allFuture": True})
    assert added.status_code in (200, 201), added.text[:300]
    assert added.json()["added"] > 1
    alerts = await money.notes(dave["userId"], "booking.invited")
    assert len(alerts) == 1
    assert alerts[0]["body"] == f"$30 each. Confirm all {added.json()['added']} lessons."
