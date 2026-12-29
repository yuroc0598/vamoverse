import httpx

from app.core import db as _db
from tests import world
from tests.stories import people
from tests.stories.conftest import business_at


async def _coach() -> tuple[dict, dict]:
    teacher, coach = await people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified', timezone = 'America/Los_Angeles' WHERE id = $1", [teacher["providerId"]])
    return teacher, coach


async def _weekly(teacher: dict) -> tuple[str, list[str]]:
    made = await world.lesson(
        teacher,
        kind="group",
        title="Weekly",
        capacity=4,
        methods=["cash"],
        priceCents=100,
        startDate=world.in_days(3),
        startTime="17:00",
        repeatWeekdays=[0, 1, 2, 3, 4, 5, 6],
    )
    return made["offering"]["id"], await people.session_ids(made["offering"]["id"])


async def test_once_to_every_week_spreads_sessions(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    made = await world.lesson(
        teacher, kind="group", title="Open Mat", capacity=4, methods=["cash"], priceCents=100, startDate=world.in_days(3), startTime="17:00"
    )
    session = await people.session_id(made["offering"]["id"])
    done = await api.patch(f"/v1/coach/sessions/{session}", headers=coach, json={"repeat": "every_week"})
    assert done.status_code == 200, done.text[:300]
    assert done.json()["repeat"] == "every_week" and done.json()["futureSessions"] > 1
    [count] = await _db.db.query("SELECT count(*)::int AS n FROM sessions WHERE offering_id = $1 AND status = 'scheduled'", [made["offering"]["id"]])
    assert count["n"] == done.json()["futureSessions"]


async def test_every_week_to_once_keeps_one_session(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    offering, ids = await _weekly(teacher)
    assert len(ids) > 2
    done = await api.patch(f"/v1/coach/sessions/{ids[0]}", headers=coach, json={"repeat": "once"})
    assert done.status_code == 200, done.text[:300]
    assert done.json()["repeat"] == "once" and done.json()["futureSessions"] == 1
    rows = await _db.db.query("SELECT id, status FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering])
    assert next(r for r in rows if r["id"] == ids[0])["status"] == "scheduled"
    assert all(r["status"] == "cancelled" for r in rows if r["id"] != ids[0])
    [row] = await _db.db.query("SELECT repeat_weekdays AS w FROM offerings WHERE id = $1", [offering])
    assert row["w"] is None


async def test_repeat_change_refused_with_future_bookings(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    _, ids = await _weekly(teacher)
    maya = await world.player("Maya Chen")
    await people.book(api, maya, ids[1], method="cash")
    refused = await api.patch(f"/v1/coach/sessions/{ids[0]}", headers=coach, json={"repeat": "once"})
    assert refused.status_code == 409, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] == "series_has_bookings"
    removed = await api.post(f"/v1/coach/sessions/{ids[0]}/remove-series", headers=coach, json={})
    assert removed.status_code == 409, removed.text[:300]
    assert removed.json()["error"]["details"]["reason"] == "series_has_bookings"


async def test_remove_series_drops_every_future_week(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    offering, ids = await _weekly(teacher)
    done = await api.post(f"/v1/coach/sessions/{ids[0]}/remove-series", headers=coach, json={})
    assert done.status_code == 200, done.text[:300]
    assert done.json()["offeringId"] == offering and len(done.json()["cancelledIds"]) == len(ids)
    [count] = await _db.db.query("SELECT count(*)::int AS n FROM sessions WHERE offering_id = $1 AND status = 'scheduled'", [offering])
    assert count["n"] == 0
    [row] = await _db.db.query("SELECT repeat_weekdays AS w FROM offerings WHERE id = $1", [offering])
    assert row["w"] is None


async def test_remove_series_refused_once_started_or_booked(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    made = await world.lesson(
        teacher, kind="group", title="Open Mat", capacity=4, methods=["cash"], priceCents=100, startDate=world.in_days(3), startTime="17:00"
    )
    session = await people.session_id(made["offering"]["id"])
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id = $1", [session])
    refused = await api.post(f"/v1/coach/sessions/{session}/remove-series", headers=coach, json={})
    assert refused.status_code == 409, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] == "session_started"
    made2 = await world.lesson(
        teacher, kind="group", title="Open Mat 2", capacity=4, methods=["cash"], priceCents=100, startDate=world.in_days(3), startTime="18:00"
    )
    session2 = await people.session_id(made2["offering"]["id"])
    await people.book(api, await world.player("Maya Chen"), session2, method="cash")
    refused2 = await api.post(f"/v1/coach/sessions/{session2}/remove-series", headers=coach, json={})
    assert refused2.json()["error"]["details"]["reason"] == "has_bookings"


async def test_started_judged_by_business_clock(api: httpx.AsyncClient) -> None:
    business_at("2026-11-23T00:25:00.000Z")
    teacher, coach = await people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified', timezone = 'America/Los_Angeles' WHERE id = $1", [teacher["providerId"]])
    made = await world.lesson(
        teacher, kind="group", title="Open Mat", capacity=4, methods=["cash"], priceCents=100, startDate="2026-11-26", startTime="17:00", repeatWeekdays=None
    )
    session = await people.session_id(made["offering"]["id"])
    [row] = await _db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session])
    business_at(row["starts_at"].strftime("%Y-%m-%dT%H:%M:00.000Z"))
    refused = await api.post(f"/v1/coach/sessions/{session}/remove-series", headers=coach, json={})
    assert refused.status_code == 409, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] == "session_started"
