import httpx
import pytest
from psycopg.errors import CheckViolation

from app.core import db
from tests import world
from tests.api.people import on_the_phone

HOURS = "/v1/coach/hours"
WEEK = [{"weekday": 1, "startTime": "09:00", "endTime": "12:00"}]


async def test_time_between_lessons_runs_0_to_175_in_steps_of_5(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach("Alex Rivera"))
    for gap in (0, 5, 95, 175):
        kept = await api.put(HOURS, headers=coach, json={"hours": WEEK, "gapMinutes": gap})
        assert kept.status_code == 200, (gap, kept.text[:200])
        assert kept.json()["gapMinutes"] == gap
    for gap in (3, 176, -5, 180):
        refused = await api.put(HOURS, headers=coach, json={"hours": WEEK, "gapMinutes": gap})
        assert refused.status_code == 422, (gap, refused.text[:200])


async def test_gap_check_lives_in_the_database() -> None:
    teacher = await world.coach("Sam Gap")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET gap_minutes = 175 WHERE id = $1", [teacher["providerId"]])
    with pytest.raises(CheckViolation):
        await db.db.query("UPDATE providers SET gap_minutes = 176 WHERE id = $1", [teacher["providerId"]])
    await db.db.query("UPDATE providers SET gap_minutes = 0 WHERE id = $1", [teacher["providerId"]])


async def test_lesson_gap_takes_35_and_95_and_open_times_follow(api: httpx.AsyncClient) -> None:
    from uuid import uuid4

    teacher = await world.coach("Alex Gap")
    assert teacher["providerId"] is not None
    phone = await on_the_phone(teacher)
    player = await on_the_phone(await world.player("Maya Gap"))
    court = (await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"name": "Center"})).json()
    await api.patch("/v1/coach/settings", headers=phone, json={"privateMinutes": 60, "ratePrivateCents": 8000})
    week = [{**WEEK[0], "courtId": court["id"]}]
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    kept = await api.put(HOURS, headers=phone, json={"hours": week, "gapMinutes": 0})
    assert kept.status_code == 200, kept.text[:200]

    async def monday_slots(pick: str | None = None) -> tuple[str | None, list[dict]]:
        open_times = (await api.get(f"/v1/coaches/{row['slug']}/open-times", headers=player, params={"role": "private", "days": 14})).json()
        for day in open_times["days"]:
            year, month, day_no = (int(part) for part in day["date"].split("-"))
            import datetime as dt

            if dt.date(year, month, day_no).weekday() != 0:
                continue
            if pick is not None:
                if day["date"] == pick:
                    return day["date"], day["slots"]
            elif len(day["slots"]) >= 2:
                return day["date"], day["slots"]
        return None, []

    picked, slots = await monday_slots()
    assert picked is not None and len(slots) >= 2
    middle = sorted(slots, key=lambda s: s["startsAt"])[1]
    booked = await api.post(
        "/v1/open-times/book", headers={**player, "Idempotency-Key": uuid4().hex}, json={"slotToken": middle["slotToken"], "method": "cash"}
    )
    assert booked.status_code == 201, booked.text[:200]
    _, booked_slots = await monday_slots(picked)
    before = [s["startsAt"] for s in booked_slots]
    day = world.in_days(3)
    read = (await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": day})).json()
    for gap in (35, 95):
        saved = await api.put("/v1/coach/lesson-gap", headers=phone, json={"gapMinutes": gap, "revision": read["revision"]})
        assert saved.status_code == 200, (gap, saved.text[:200])
        assert saved.json()["gapMinutes"] == gap
        read = (await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": day})).json()
        assert read["gapMinutes"] == gap
    assert picked is not None
    _, after_slots = await monday_slots(picked)
    after = [s["startsAt"] for s in after_slots]
    assert after != before and len(after) < len(before)
    refused = await api.put("/v1/coach/lesson-gap", headers=phone, json={"gapMinutes": 37, "revision": read["revision"]})
    assert refused.status_code == 422, refused.text[:200]
