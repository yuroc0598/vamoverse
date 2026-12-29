from datetime import UTC, timedelta

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import business_at


async def _private(teacher: dict) -> str:
    made = await world.lesson(teacher, kind="private", capacity=1, audience="all", priceCents=9000, methods=["cash"])
    return await people.session_id(made["offering"]["id"])


async def test_add_date_before_business_today_succeeds(api: httpx.AsyncClient) -> None:
    business_at("2026-12-01T00:25:00.000Z")
    teacher, coach = await people.coach()
    made = await world.lesson(
        teacher, kind="private", title="Private", capacity=1, audience="all", methods=["cash"], priceCents=9000, startTime="09:00", startDate="2026-12-04"
    )
    done = await api.post(f"/v1/coach/offerings/{made['offering']['id']}/dates", headers=coach, json={"date": "2026-12-03"})
    assert done.status_code == 200, done.text[:300]
    [row] = await _db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [done.json()["sessionId"]])
    assert row["starts_at"].strftime("%Y-%m-%dT%H:%M:%S.000Z") == "2026-12-03T17:00:00.000Z"


async def test_unanswered_coach_move_shows_todo_before_business_today(api: httpx.AsyncClient) -> None:
    business_at(world.now_utc().strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    teacher, coach = await people.coach()
    session = await _private(teacher)
    day = world.in_days(2)
    await _db.db.query(
        "UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1",
        [session, world.la_stamp(day, "09:00"), world.la_stamp(day, "10:00")],
    )
    maya = await world.player("Noah")
    made = await people.book(api, maya, session, method="cash")
    moved = await api.post(f"/v1/coach/sessions/{session}/move", headers=coach, json={"startTime": "10:30"})
    assert moved.status_code == 200, moved.text[:300]
    [mark] = await _db.db.query("SELECT moved_by_coach AS moved FROM bookings WHERE id = $1", [made["booking"]["id"]])
    assert mark["moved"] is True
    todo = await api.get("/v1/todo", headers=await on_the_phone(maya))
    assert f"move:{made['booking']['id']}" in [card["id"] for card in todo.json()["cards"]]


async def test_decline_marks_business_time_not_wall_time(api: httpx.AsyncClient) -> None:
    business_at((world.now_utc() - timedelta(days=8)).strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    fixture = world.now_utc() - timedelta(days=8)
    teacher, coach = await people.coach()
    await people.pay_methods(api, coach, cash=False)
    made = await world.lesson(teacher, kind="private", title="Private", capacity=1, audience="all", methods=["venmo"], priceCents=6000)
    session = await people.session_id(made["offering"]["id"])
    maya = await world.player("Maya Chen")
    booked = await people.book(api, maya, session, method="venmo")
    moved = await api.post(f"/v1/coach/sessions/{session}/move", headers=coach, json={"startTime": "20:30"})
    assert moved.status_code == 200, moved.text[:300]
    declined = await api.post(f"/v1/bookings/{booked['booking']['id']}/decline-change", headers=await on_the_phone(maya), json={})
    assert declined.status_code == 200, declined.text[:300]
    [row] = await _db.db.query("SELECT move_declined_at AS declined FROM bookings WHERE id = $1", [booked["booking"]["id"]])
    assert row["declined"] is not None
    at = row["declined"].replace(tzinfo=UTC)
    assert abs((at - fixture).total_seconds()) < 5 * 60
    assert abs((at - world.now_utc()).total_seconds()) > 24 * 3600
