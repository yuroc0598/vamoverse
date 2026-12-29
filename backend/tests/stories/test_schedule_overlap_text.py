from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.stories import people


async def _hours_coach(api: httpx.AsyncClient, day: str, start: str = "09:00", end: str = "13:00") -> tuple[dict, dict]:
    teacher, headers = await people.coach("Coach Alex")
    await people.pay_methods(api, headers)
    weekday = world.api_weekday(day)
    court = await api.post("/v1/coach/courts", headers={**headers, "Idempotency-Key": uuid4().hex}, json={"name": "Acorn Park"})
    assert court.status_code in (200, 201), court.text[:200]
    hours = await api.put(
        "/v1/coach/hours", headers=headers, json={"hours": [{"weekday": weekday, "startTime": start, "endTime": end, "courtId": court.json()["id"]}]}
    )
    assert hours.status_code == 200, hours.text[:300]
    await _db.db.query("UPDATE providers SET gap_minutes = 0 WHERE id = $1", [teacher["providerId"]])
    return teacher, headers


def _group(day: str, start: str = "09:30", **extra) -> dict:
    return {
        "kind": "group",
        "title": "Clinic",
        "capacity": 6,
        "priceCents": 0,
        "methods": [],
        "audience": "adults",
        "startDate": day,
        "startTime": start,
        "durationMinutes": 60,
        "holidays": "keep",
        **extra,
    }


async def _create(api: httpx.AsyncClient, headers: dict, body: dict) -> httpx.Response:
    return await api.post("/v1/coach/offerings", headers={**headers, "Idempotency-Key": uuid4().hex}, json=body)


async def test_two_clashes_name_those_hours(api: httpx.AsyncClient) -> None:
    day = world.in_days(9)
    _, headers = await _hours_coach(api, day)
    for start in ("09:00", "10:00"):
        made = await _create(api, headers, _group(day, start=start))
        assert made.status_code == 201, made.text[:300]
    denied = await _create(api, headers, _group(day))
    assert denied.status_code == 409, denied.text[:300]
    body = denied.json()["error"]
    assert body["details"]["reason"] == "overlap_empty"
    assert "2 open times at those hours" in body["message"]


async def test_same_hours_clashes_count_together(api: httpx.AsyncClient) -> None:
    day = world.in_days(9)
    _, headers = await _hours_coach(api, day)
    for single in (day, world.in_days(16)):
        made = await _create(api, headers, _group(single, start="09:00"))
        assert made.status_code == 201, made.text[:300]
    denied = await _create(api, headers, _group(day, repeatWeekdays=[world.api_weekday(day)], endDate=world.in_days(16)))
    assert denied.status_code == 409, denied.text[:300]
    body = denied.json()["error"]
    assert body["details"]["reason"] == "overlap_empty"
    assert "2 open times at" in body["message"] and "those hours" not in body["message"]


async def test_event_days_many_names_both_days(api: httpx.AsyncClient) -> None:
    teacher, headers = await people.coach("Coach Alex")
    await people.pay_methods(api, headers)
    camp = await people.make_camp(api, headers, ["cash"], options=[{"label": "Whole camp", "priceCents": 20000}], audience="adults", days=9)
    start = (await _db.db.query("SELECT min(starts_at)::date::text AS d FROM event_days WHERE event_id = $1", [camp["event_id"]]))[0]["d"]
    second = (
        await _db.db.query("SELECT starts_at::date::text AS d FROM event_days WHERE event_id = $1 ORDER BY starts_at OFFSET 1 LIMIT 1", [camp["event_id"]])
    )[0]["d"]
    denied = await api.post(
        "/v1/coach/offerings",
        headers={**headers, "Idempotency-Key": uuid4().hex},
        json=_group(start, startTime="10:00", repeatWeekdays=[world.api_weekday(start), world.api_weekday(second)], endDate=second),
    )
    assert denied.status_code == 409, denied.text[:300]
    body = denied.json()["error"]
    assert body["details"]["reason"] == "overlap_event"
    assert "Summer Camp on" in body["message"] and " and " in body["message"]
    _ = teacher


async def test_single_skipped_event_day_offers_nothing_left(api: httpx.AsyncClient) -> None:
    _, headers = await people.coach("Coach Alex")
    await people.pay_methods(api, headers)
    camp = await people.make_camp(api, headers, ["cash"], options=[{"label": "Whole camp", "priceCents": 20000}], audience="adults", days=9)
    [day] = await _db.db.query("SELECT min(starts_at)::date::text AS d FROM event_days WHERE event_id = $1", [camp["event_id"]])
    made = await api.post(
        "/v1/coach/offerings", headers={**headers, "Idempotency-Key": uuid4().hex}, json=_group(day["d"], startTime="10:00", skipEventDays=True)
    )
    assert made.status_code == 201, made.text[:300]
    sessions = await _db.db.query("SELECT count(*)::int AS n FROM sessions WHERE offering_id = $1 AND status = 'scheduled'", [made.json()["offering"]["id"]])
    assert sessions == [{"n": 0}]


async def test_plain_dates_pass_the_holiday_check(api: httpx.AsyncClient) -> None:
    _, headers = await people.coach("Coach Alex")
    await people.pay_methods(api, headers)
    made = await api.post("/v1/coach/offerings", headers={**headers, "Idempotency-Key": uuid4().hex}, json=_group(world.in_days(9), holidays="skip"))
    assert made.status_code == 201, made.text[:300]


async def test_plain_series_passes_the_holiday_check(api: httpx.AsyncClient) -> None:
    day = world.in_days(30)
    _, headers = await people.coach("Coach Alex")
    await people.pay_methods(api, headers)
    made = await api.post(
        "/v1/coach/offerings",
        headers={**headers, "Idempotency-Key": uuid4().hex},
        json=_group(day, holidays="skip", repeatWeekdays=[world.api_weekday(day)], endDate=world.in_days(37)),
    )
    assert made.status_code == 201, made.text[:300]
    sessions = await _db.db.query("SELECT count(*)::int AS n FROM sessions WHERE offering_id = $1 AND status = 'scheduled'", [made.json()["offering"]["id"]])
    assert sessions == [{"n": 2}]
