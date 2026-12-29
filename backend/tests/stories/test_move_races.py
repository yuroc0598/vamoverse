import asyncio

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def _race_world(api: httpx.AsyncClient) -> tuple[dict, dict, str, str, str, str]:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    day = world.api_weekday(world.in_days(3))
    made = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        audience="all",
        priceCents=4000,
        methods=["cash"],
        startTime="09:00",
        repeatWeekdays=[day, (day + 1) % 7, (day + 2) % 7],
        endDate=world.in_days(30),
    )
    targets = (await people.session_ids(made["offering"]["id"]))[:3]
    player = await world.player()
    booked = await api.post("/v1/bookings", headers=await on_the_phone(player), json={"sessionId": targets[0], "method": "cash"})
    assert booked.status_code == 201, booked.text[:200]
    return teacher, await on_the_phone(player), booked.json()["booking"]["id"], targets[0], targets[1], targets[2]


async def _seats(session_id: str) -> int:
    [row] = await _db.db.query("SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status = 'confirmed'", [session_id])
    return row["n"]


async def _notices() -> int:
    [row] = await _db.db.query("SELECT count(*)::int AS n FROM notifications WHERE kind = 'booking.moved_by_player'")
    return row["n"]


async def test_concurrent_moves_leave_one_winner_and_a_conflict(api: httpx.AsyncClient) -> None:
    _, phone, booking_id, a, b, c = await _race_world(api)
    first, second = await asyncio.gather(
        api.post(f"/v1/bookings/{booking_id}/move", headers=phone, json={"sessionId": b}),
        api.post(f"/v1/bookings/{booking_id}/move", headers=phone, json={"sessionId": c}),
    )
    codes = sorted([first.status_code, second.status_code])
    assert codes == [200, 409], (first.text[:200], second.text[:200])
    loser = first if first.status_code == 409 else second
    assert loser.json()["error"]["details"]["reason"] == "time_unavailable"
    assert loser.json()["error"]["message"] == "That time isn’t open any more. Pick another one."
    [row] = await _db.db.query("SELECT session_id FROM bookings WHERE id = $1", [booking_id])
    assert row["session_id"] in (b, c)
    assert [await _seats(a), await _seats(b), await _seats(c)] == [0, 1, 0] if row["session_id"] == b else [0, 0, 1]
    assert await _notices() == 1


async def test_repeat_move_is_already_there_with_no_second_notice(api: httpx.AsyncClient) -> None:
    _, phone, booking_id, a, b, _ = await _race_world(api)
    done = await api.post(f"/v1/bookings/{booking_id}/move", headers=phone, json={"sessionId": b})
    assert done.status_code == 200, done.text[:200]
    assert done.json()["message"].startswith("Moved to ")
    assert await _notices() == 1
    again = await api.post(f"/v1/bookings/{booking_id}/move", headers=phone, json={"sessionId": b})
    assert again.json()["message"] == "You’re already booked at that time."
    assert [await _seats(a), await _seats(b)] == [0, 1]
    assert await _notices() == 1


async def test_move_back_to_the_start_after_a_win_is_a_conflict(api: httpx.AsyncClient) -> None:
    _, phone, booking_id, a, b, _ = await _race_world(api)
    first, second = await asyncio.gather(
        api.post(f"/v1/bookings/{booking_id}/move", headers=phone, json={"sessionId": b}),
        api.post(f"/v1/bookings/{booking_id}/move", headers=phone, json={"sessionId": a}),
    )
    [row] = await _db.db.query("SELECT session_id FROM bookings WHERE id = $1", [booking_id])
    assert row["session_id"] == b
    assert sorted([first.status_code, second.status_code]) != [500, 500]
    assert await _notices() <= 1


async def test_cancel_prices_by_the_current_session_time(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    made = await world.lesson(teacher, kind="group", capacity=4, audience="all", priceCents=4000, methods=["cash"], startTime="09:00")
    ids = await people.session_ids(made["offering"]["id"])
    far, near = ids[0], ids[-1]
    await people.soon(near)
    player = await world.player()
    booked = await api.post("/v1/bookings", headers=await on_the_phone(player), json={"sessionId": far, "method": "cash"})
    assert booked.status_code == 201, booked.text[:200]
    booking_id = booked.json()["booking"]["id"]
    moved = await api.post(f"/v1/bookings/{booking_id}/move", headers=await on_the_phone(player), json={"sessionId": near})
    assert moved.status_code == 200, moved.text[:200]
    cancelled = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=await on_the_phone(player), json={})
    assert cancelled.status_code == 200, cancelled.text[:200]
    [row] = await _db.db.query("SELECT status, session_id FROM bookings WHERE id = $1", [booking_id])
    assert (row["status"], row["session_id"]) == ("late_cancelled", near)


async def test_concurrent_cancel_and_move_do_not_deadlock(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    made = await world.lesson(teacher, kind="private", capacity=1, audience="all", priceCents=4000, methods=["cash"], startTime="09:00")
    ids = await people.session_ids(made["offering"]["id"])
    player = await world.player()
    booked = await api.post("/v1/bookings", headers=await on_the_phone(player), json={"sessionId": ids[0], "method": "cash"})
    booking_id = booked.json()["booking"]["id"]
    phone = await on_the_phone(player)
    coach = await on_the_phone(teacher)
    [day] = await _db.db.query(
        "SELECT ((s.starts_at AT TIME ZONE o.timezone)::date)::text AS day FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1", [ids[0]]
    )
    first, second = await asyncio.gather(
        api.post(f"/v1/bookings/{booking_id}/cancel", headers=phone, json={}),
        api.post(f"/v1/coach/sessions/{ids[0]}/move", headers=coach, json={"date": day["day"], "startTime": "10:30"}),
    )
    assert first.status_code in (200, 409), first.text[:200]
    assert second.status_code in (200, 409), second.text[:200]
    [row] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert row["status"] in ("cancelled", "late_cancelled", "confirmed")
