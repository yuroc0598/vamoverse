import datetime

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.test_read_fragments import _read, iso

LA = "America/Los_Angeles"


async def _coach(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET private_minutes = 60, timezone = $2 WHERE id = $1", [coach["providerId"], LA])
    phone = await on_the_phone(coach)
    saved = await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": "court-range-1"}, json={"name": "Acorn Park"})
    assert saved.status_code == 201, saved.text[:200]
    return {"coach": coach, "phone": phone}


def _monday() -> str:
    day = world.in_days(3)
    while world.api_weekday(day) != 1:
        day = (datetime.date(int(day[:4]), int(day[5:7]), int(day[8:10])) + datetime.timedelta(days=1)).isoformat()
    return day


def _add_days(day: str, n: int) -> str:
    return (datetime.date(int(day[:4]), int(day[5:7]), int(day[8:10])) + datetime.timedelta(days=n)).isoformat()


async def test_add_refused_for_busy_day_with_and_without_range(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach_id = made["coach"]["providerId"]
    mon = _monday()
    wed = _add_days(mon, 2)
    off = await api.post(
        "/v1/coach/time-off",
        headers={**phone, "Idempotency-Key": "off-wed-1"},
        json={"date": wed, "startTime": "10:00", "endTime": "11:00", "weekly": False},
    )
    assert off.status_code == 201
    before = await db.db.query("SELECT availability_revision FROM providers WHERE id = $1", [coach_id])
    read = await _read(api, phone, wed)
    for tag, span in [("norange", {}), ("week", {"range": {"from": mon, "to": _add_days(mon, 6)}})]:
        done = await api.post(
            "/v1/coach/availability",
            headers={**phone, "Idempotency-Key": f"add-wed-{tag}"},
            json={
                "date": wed,
                "recurrence": "once",
                "court": {"mode": "default"},
                "revision": read["revision"],
                "startsAt": iso(wed, "09:00", LA),
                "endsAt": iso(wed, "12:00", LA),
                **span,
            },
        )
        details = done.json()["error"]["details"]
        assert (refusal(done)[0:2], details["reason"], details["field"], details["kind"], details["date"]) == (
            (409, "conflict"),
            "overlaps_busy",
            "end",
            "busy",
            wed,
        )
        assert await db.db.query("SELECT availability_revision FROM providers WHERE id = $1", [coach_id]) == before


async def test_clean_add_inside_week_returns_that_week(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    mon = _monday()
    wed = _add_days(mon, 2)
    off = await api.post(
        "/v1/coach/time-off",
        headers={**phone, "Idempotency-Key": "off-mon-1"},
        json={"date": mon, "startTime": "09:00", "endTime": "12:00", "weekly": False},
    )
    assert off.status_code == 201
    read = await _read(api, phone, wed)
    done = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": "add-wed-clean"},
        json={
            "date": wed,
            "recurrence": "once",
            "court": {"mode": "default"},
            "revision": read["revision"],
            "range": {"from": mon, "to": _add_days(mon, 6)},
            "startsAt": iso(wed, "09:00", LA),
            "endsAt": iso(wed, "12:00", LA),
        },
    )
    assert done.status_code == 201, done.text[:200]
    days = done.json()["days"]
    assert len(days) == 7
    assert [len(d["occurrences"]) for d in days] == [0, 0, 1, 0, 0, 0, 0]
    assert days[2]["date"] == wed


async def test_range_missing_target_day_refused_before_write(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach_id = made["coach"]["providerId"]
    mon = _monday()
    wed = _add_days(mon, 2)
    before = await db.db.query("SELECT availability_revision FROM providers WHERE id = $1", [coach_id])
    read = await _read(api, phone, wed)
    done = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": "add-wed-badrange"},
        json={
            "date": wed,
            "recurrence": "once",
            "court": {"mode": "default"},
            "revision": read["revision"],
            "range": {"from": mon, "to": _add_days(mon, 1)},
            "startsAt": iso(wed, "09:00", LA),
            "endsAt": iso(wed, "12:00", LA),
        },
    )
    assert refusal(done)[2] == "range_invalid"
    assert await db.db.query("SELECT availability_revision FROM providers WHERE id = $1", [coach_id]) == before
