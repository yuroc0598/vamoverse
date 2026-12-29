import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people


async def _courts(api: httpx.AsyncClient, coach: dict) -> tuple[str, str]:
    north = await api.post("/v1/coach/courts", headers=coach, json={"name": "North Courts"})
    assert north.status_code == 201, north.text[:200]
    south = await api.post("/v1/coach/courts", headers=coach, json={"name": "South Courts"})
    assert south.status_code == 201, south.text[:200]
    return north.json()["id"], south.json()["id"]


async def _booked_private(teacher: dict) -> tuple[str, str, dict]:
    made = await world.lesson(teacher, kind="private", capacity=1, audience="all", priceCents=6000, methods=["cash"])
    session = {"id": await people.session_id(made["offering"]["id"])}
    player = await world.player()
    booking = await world.booked(player, session["id"], method="cash")
    return session["id"], booking["booking"]["id"], player


async def _detail(api: httpx.AsyncClient, headers: dict, booking_id: str) -> dict:
    seen = await api.get(f"/v1/bookings/{booking_id}", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def test_court_only_move_sets_per_date_court_and_pends(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    _, south = await _courts(api, coach)
    session_id, booking_id, player = await _booked_private(teacher)
    [before] = await _db.db.query("SELECT starts_at, ends_at FROM sessions WHERE id = $1", [session_id])
    out = await api.post(f"/v1/coach/sessions/{session_id}/move", headers=coach, json={"courtId": south})
    assert out.json()["moved"] is False
    assert out.json()["notified"] == 1
    [row] = await _db.db.query(
        'SELECT s.starts_at, s.ends_at, s.court_id AS court, o.court_id AS "offCourt" FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1',
        [session_id],
    )
    assert (row["starts_at"], row["ends_at"], row["court"], row["offCourt"]) == (before["starts_at"], before["ends_at"], south, None)
    detail = await _detail(api, await on_the_phone(player), booking_id)
    assert detail["change"]["state"] == "pending"
    assert "South Courts" in detail["moveAsk"]["text"]
    assert detail["session"]["locationName"] == "South Courts"
    await api.post(f"/v1/bookings/{booking_id}/accept-change", headers=await on_the_phone(player))
    assert (await _detail(api, await on_the_phone(player), booking_id))["change"]["state"] == "accepted"


async def test_court_move_keeps_siblings_and_history_on_offering_court(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    north, south = await _courts(api, coach)
    day = world.in_days(3)
    made = await world.lesson(teacher, kind="group", capacity=4, audience="all", repeatWeekdays=[world.api_weekday(day)], endDate=world.in_days(30))
    ids = await people.session_ids(made["offering"]["id"])
    assert len(ids) > 2
    await _db.db.query("UPDATE offerings SET court_id = $2 WHERE id = $1", [made["offering"]["id"], north])
    await world.booked(await world.player(), ids[0], method="cash")
    await _db.db.query(
        "UPDATE sessions SET starts_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '1 hour' WHERE id = $1", [ids[1]]
    )
    moved = await api.post(f"/v1/coach/sessions/{ids[0]}/move", headers=coach, json={"courtId": south})
    assert moved.status_code == 200, moved.text[:200]
    rows = await _db.db.query(
        'SELECT s.id, s.court_id AS court, o.court_id AS "offCourt" FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.offering_id = $1',
        [made["offering"]["id"]],
    )
    assert next(row for row in rows if row["id"] == ids[0])["court"] == south
    assert all(row["court"] is None for row in rows if row["id"] != ids[0])
    assert all(row["offCourt"] == north for row in rows)


async def test_court_change_invalidates_prior_acceptance(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    _, south = await _courts(api, coach)
    session_id, booking_id, player = await _booked_private(teacher)
    phone = await on_the_phone(player)
    await api.post(f"/v1/coach/sessions/{session_id}/move", headers=coach, json={"startTime": "20:30"})
    await api.post(f"/v1/bookings/{booking_id}/accept-change", headers=phone)
    await api.post(f"/v1/coach/sessions/{session_id}/move", headers=coach, json={"courtId": south})
    assert (await _detail(api, phone, booking_id))["change"]["state"] == "pending"


async def test_repeat_and_court_are_validated(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    await _courts(api, coach)
    session_id, _, _ = await _booked_private(teacher)
    repeat = await api.patch(f"/v1/coach/sessions/{session_id}", headers=coach, json={"repeat": "every_week"})
    assert refusal(repeat)[0:2] == (409, "conflict"), repeat.text[:200]
    missing = await api.post(f"/v1/coach/sessions/{session_id}/move", headers=coach, json={"courtId": "crt_nope"})
    assert refusal(missing)[0:2] == (404, "not_found"), missing.text[:200]
