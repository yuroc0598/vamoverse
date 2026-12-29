import asyncio

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient, card: bool):
    if card:
        headers = await people.card_coach(api)
        return await people.teacher("Alex Rivera"), headers
    teacher, coach = await people.coach()
    await people.pay_methods(api, coach, cash=False)
    return teacher, coach


async def _book(api: httpx.AsyncClient, person, session_id: str, method: str) -> dict:
    made = await api.post("/v1/bookings", headers=await on_the_phone(person), json={"sessionId": session_id, "method": method})
    assert made.status_code == 201, made.text[:300]
    return made.json()["booking"]


async def _full_lesson(api: httpx.AsyncClient, method: str) -> dict:
    teacher, coach = await _coach(api, card=(method == "card"))
    lesson = await world.lesson(teacher, kind="group", capacity=1, priceCents=3500, methods=[method], audience="adults")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [lesson["offering"]["id"]])
    maya = await world.player("Maya Chen")
    first = await _book(api, maya, session["id"], method)
    if method == "card":
        await people.pay_booking(api, first["id"], await on_the_phone(maya))
    ava = await world.player("Ava Patel")
    waiting = await _book(api, ava, session["id"], method)
    assert waiting["status"] == "waitlisted", waiting
    return {"teacher": teacher, "coach": coach, "session": session, "ava": ava, "booking_id": waiting["id"]}


async def _roster(api: httpx.AsyncClient, found: dict) -> list:
    roster = await api.get(f"/v1/coach/sessions/{found['session']['id']}/roster", headers=found["coach"])
    assert roster.status_code == 200, roster.text[:300]
    return roster.json()["items"]


async def test_venmo_admit_puts_them_straight_in_over_capacity(api: httpx.AsyncClient) -> None:
    found = await _full_lesson(api, "venmo")
    [row] = [r for r in await _roster(api, found) if r["bookingId"] == found["booking_id"]]
    assert row["actions"]["admit"] is True
    assert row["admitLabel"] == "Admit Ava"
    assert row["admitConfirm"] == "Clinic is full (1 of 1). That makes 2 players, and Ava will be asked to pay $35."
    done = await api.post(f"/v1/coach/bookings/{found['booking_id']}/admit", headers=keyed(found["coach"]), json={})
    assert done.status_code == 200, done.text[:300]
    [live] = await _db.db.query(
        "SELECT (SELECT capacity FROM sessions WHERE id = $1) AS capacity, count(*) AS seated FROM bookings WHERE session_id = $1 AND status = 'confirmed'",
        [found["session"]["id"]],
    )
    assert (live["capacity"], live["seated"]) == (1, 2)
    notes = await _db.db.query("SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'waitlist.confirmed'", [found["ava"]["userId"]])
    assert len(notes) == 1
    assert "Clinic" in notes[0]["title"]


async def test_card_admit_books_them_straight_in(api: httpx.AsyncClient) -> None:
    found = await _full_lesson(api, "card")
    done = await api.post(f"/v1/coach/bookings/{found['booking_id']}/admit", headers=keyed(found["coach"]), json={})
    assert done.status_code == 200, done.text[:300]
    assert done.json()["message"] == "Ava is in. Ava Patel was told."
    [row] = await _db.db.query("SELECT status, payment_status AS pay, price_cents AS cents FROM bookings WHERE id = $1", [found["booking_id"]])
    assert (row["status"], row["pay"], row["cents"]) == ("confirmed", "due", 3500)
    notes = await _db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'waitlist.confirmed'", [found["ava"]["userId"]])
    assert len(notes) == 1


async def test_double_admit_loses_and_the_gone_booking_is_not_waiting(api: httpx.AsyncClient) -> None:
    found = await _full_lesson(api, "venmo")
    first, second = await asyncio.gather(
        api.post(f"/v1/coach/bookings/{found['booking_id']}/admit", headers=keyed(found["coach"]), json={}),
        api.post(f"/v1/coach/bookings/{found['booking_id']}/admit", headers=keyed(found["coach"]), json={}),
    )
    assert sorted([first.status_code, second.status_code]) == [200, 409]
    lost = first if first.status_code == 409 else second
    assert refusal(lost) == (409, "conflict", "not_waiting"), lost.text[:300]
    [capacity] = await _db.db.query("SELECT capacity FROM sessions WHERE id = $1", [found["session"]["id"]])
    assert capacity["capacity"] == 1
    gone = await api.post(f"/v1/bookings/{found['booking_id']}/cancel", headers=keyed(await on_the_phone(found["ava"])), json={})
    assert gone.status_code == 200, gone.text[:300]
    again = await api.post(f"/v1/coach/bookings/{found['booking_id']}/admit", headers=keyed(found["coach"]), json={})
    assert refusal(again) == (409, "conflict", "not_waiting"), again.text[:300]


async def test_admit_then_leave_returns_to_the_limit(api: httpx.AsyncClient) -> None:
    found = await _full_lesson(api, "venmo")
    sam = await world.player("Sam Okafor")
    extra = await _book(api, sam, found["session"]["id"], "venmo")
    assert extra["status"] == "waitlisted", extra
    [booked] = [r for r in await _roster(api, found) if r["status"] == "confirmed"]
    assert booked["removeConfirm"] == (
        "Remove Maya Chen? Nothing was paid, so there’s nothing to refund. Maya will be told. Ava Patel, who is waiting, is offered the spot."
    )
    admit = await api.post(f"/v1/coach/bookings/{found['booking_id']}/admit", headers=keyed(found["coach"]), json={})
    assert admit.status_code == 200, admit.text[:300]
    [after] = [r for r in await _roster(api, found) if r["bookingId"] == booked["bookingId"]]
    assert "who is waiting" not in after["removeConfirm"]
    [over] = await _db.db.query(
        "SELECT (SELECT capacity FROM sessions WHERE id = $1) AS capacity, count(*) AS seated FROM bookings WHERE session_id = $1 AND status = 'confirmed'",
        [found["session"]["id"]],
    )
    assert (over["capacity"], over["seated"]) == (1, 2)
    drop = await api.post(f"/v1/bookings/{booked['bookingId']}/cancel", headers=keyed(found["coach"]), json={})
    assert drop.status_code == 200, drop.text[:300]
    [still] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [extra["id"]])
    assert still["status"] == "waitlisted"
    leave = await api.post(f"/v1/bookings/{found['booking_id']}/cancel", headers=keyed(await on_the_phone(found["ava"])), json={})
    assert leave.status_code == 200, leave.text[:300]
    [back] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [extra["id"]])
    assert back["status"] == "offered"
    [capacity] = await _db.db.query("SELECT capacity FROM sessions WHERE id = $1", [found["session"]["id"]])
    assert capacity["capacity"] == 1


async def test_private_admit_into_a_clash_warns_first(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach(api, card=False)
    day = world.in_days(3)
    first = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"], audience="adults", startDate=day, startTime="16:00")
    second = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"], audience="adults", startDate=day, startTime="16:00")
    [other] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [second["offering"]["id"]])
    maya = await world.player("Maya Chen")
    held = await _book(api, maya, other["id"], "venmo")
    sam = await world.player("Sam Okafor")
    waiting = await _book(api, sam, other["id"], "venmo")
    assert waiting["status"] == "waitlisted", waiting
    leo = await world.player("Leo Kim")
    leo_player = {"id": await people.player_id(leo["userId"])}
    [a_session] = await _db.db.query(
        "SELECT s.id, s.offering_id, s.provider_id FROM sessions s WHERE s.offering_id = $1 ORDER BY s.starts_at LIMIT 1", [first["offering"]["id"]]
    )
    await _db.db.query(
        "INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, pay_method, price_cents,"
        " payment_status)"
        " VALUES ('bkg_clashleo', $1, $2, $3, $4, 'Leo Kim', $5, 'confirmed', 'venmo', 9000, 'due')",
        [a_session["id"], a_session["offering_id"], a_session["provider_id"], leo_player["id"], leo["userId"]],
    )
    [row] = [r for r in await _roster(api, {"coach": coach, "session": other}) if r["bookingId"] == waiting["id"]]
    assert row["admitConfirm"] is None
    drop = await api.post(f"/v1/bookings/{held['id']}/cancel", headers=keyed(await on_the_phone(maya)), json={})
    assert drop.status_code == 200, drop.text[:300]
    [open_row] = [r for r in await _roster(api, {"coach": coach, "session": other}) if r["bookingId"] == waiting["id"]]
    assert open_row["admitConfirm"].startswith("You already have Leo Kim at 4:00 PM"), open_row["admitConfirm"]


async def test_over_limit_lesson_and_camp_stay_editable(api: httpx.AsyncClient) -> None:
    found = await _full_lesson(api, "venmo")
    admit = await api.post(f"/v1/coach/bookings/{found['booking_id']}/admit", headers=keyed(found["coach"]), json={})
    assert admit.status_code == 200, admit.text[:300]
    changed = await api.patch(f"/v1/coach/sessions/{found['session']['id']}", headers=keyed(found["coach"]), json={"capacity": 1, "note": "Bring balls"})
    assert changed.status_code == 200, changed.text[:300]
    [session] = await _db.db.query("SELECT capacity FROM sessions WHERE id = $1", [found["session"]["id"]])
    assert session["capacity"] == 1
    teacher = found["teacher"]
    group = await world.lesson(teacher, kind="group", capacity=3, priceCents=3500, methods=["venmo"], audience="adults", startTime="08:00")
    [gid] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    for name in ["A One", "B Two", "C Three"]:
        await _book(api, await world.player(name), gid["id"], "venmo")
    lower = await api.patch(f"/v1/coach/sessions/{gid['id']}", headers=keyed(found["coach"]), json={"capacity": 2})
    assert lower.status_code == 409, lower.text[:300]
    [offering] = await _db.db.query("SELECT offering_id AS id FROM sessions WHERE id = $1", [found["session"]["id"]])
    saved = await api.patch(f"/v1/coach/offerings/{offering['id']}", headers=keyed(found["coach"]), json={"priceCents": 4000})
    assert saved.status_code == 200, saved.text[:300]
    [kept] = await _db.db.query("SELECT capacity FROM sessions WHERE id = $1", [found["session"]["id"]])
    assert kept["capacity"] == 1


async def _answer_open_claims(api, coach, booking_id: str | None = None, registration_id: str | None = None) -> None:
    if booking_id:
        rows = await _db.db.query("SELECT id FROM claim_checks WHERE booking_id = $1 AND answered_at IS NULL", [booking_id])
    else:
        rows = await _db.db.query("SELECT id FROM claim_checks WHERE registration_id = $1 AND answered_at IS NULL", [registration_id])
    for row in rows:
        answered = await api.post(f"/v1/coach/money/checks/{row['id']}/answer", headers=coach, json={"got": True})
        assert answered.status_code == 200, answered.text[:300]


async def _net(booking_id: str) -> dict:
    [row] = await _db.db.query("SELECT COALESCE(sum(amount_cents), 0)::int AS n FROM outside_receipts r WHERE booking_id = $1", [booking_id])
    return row["n"]


async def _paid_cycle(api: httpx.AsyncClient, coach, person, booking_id: str) -> None:
    mine = await on_the_phone(person)
    sent = await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=keyed(mine), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:300]
    paid = await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers=keyed(coach), json={})
    assert paid.status_code == 200, paid.text[:300]
    undone = await api.post(f"/v1/coach/bookings/{booking_id}/undo-mark-paid", headers=keyed(coach), json={})
    assert undone.status_code == 200, undone.text[:300]


async def test_undo_noshow_and_late_cancel_still_record_what_was_sent(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach Lee")
    await _db.db.query(
        "UPDATE providers SET no_show_fee_pct = 50, late_cancel_fee_pct = 50, cancel_window_hours = 48, venmo_handle = 'alex-tennis' WHERE id = $1",
        [teacher["providerId"]],
    )
    coach = await on_the_phone(teacher)
    lesson = await world.lesson(teacher, kind="group", capacity=4, priceCents=8000, methods=["venmo"], audience="adults", startDate=world.in_days(1))
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [lesson["offering"]["id"]])
    dana = await world.player("Dana Lee")
    first = await _book(api, dana, session["id"], "venmo")
    await _paid_cycle(api, coach, dana, first["id"])
    gone = await api.post(f"/v1/bookings/{first['id']}/cancel", headers=keyed(await on_the_phone(dana)), json={})
    assert gone.status_code == 200, gone.text[:300]
    assert await _net(first["id"]) == 0
    await _answer_open_claims(api, coach, booking_id=first["id"])
    assert await _net(first["id"]) == 8000
    sam = await world.player("Sam Okafor")
    second = await _book(api, sam, session["id"], "venmo")
    await _paid_cycle(api, coach, sam, second["id"])
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    attended = await api.put(f"/v1/coach/bookings/{second['id']}/attendance", headers=coach, json={"outcome": "no_show"})
    assert attended.status_code == 200, attended.text[:300]
    await _answer_open_claims(api, coach, booking_id=second["id"])
    assert await _net(second["id"]) == 8000


async def test_private_never_becomes_two_player_and_semi_stops_at_four(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach(api, card=False)
    private = await world.lesson(teacher, kind="private", title="Private", capacity=1, priceCents=9000, methods=["venmo"], audience="adults")
    [private_session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [private["offering"]["id"]])
    await _book(api, await world.player("Maya Chen"), private_session["id"], "venmo")
    waiting = await _book(api, await world.player("Ava Patel"), private_session["id"], "venmo")
    assert waiting["status"] == "waitlisted", waiting
    [row] = [r for r in await _roster(api, {"session": private_session, "coach": coach}) if r["bookingId"] == waiting["id"]]
    assert (row["admitLabel"], row["admitConfirm"], row["actions"]["admit"]) == (None, None, False)
    denied = await api.post(f"/v1/coach/bookings/{waiting['id']}/admit", headers=keyed(coach), json={})
    assert denied.status_code == 409, denied.text[:300]
    assert denied.json()["error"]["message"] == "A private lesson is for one player."
    assert denied.json()["error"]["details"]["reason"] == "capacity_max"
    semi = await world.lesson(teacher, kind="semi_private", title="Semi", capacity=4, priceCents=5000, methods=["venmo"], audience="adults", startTime="08:00")
    [semi_session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [semi["offering"]["id"]])
    for name in ["A One", "B Two", "C Three", "D Four"]:
        await _book(api, await world.player(name), semi_session["id"], "venmo")
    fifth = await _book(api, await world.player("E Five"), semi_session["id"], "venmo")
    assert fifth["status"] == "waitlisted", fifth
    [fifth_row] = [r for r in await _roster(api, {"session": semi_session, "coach": coach}) if r["bookingId"] == fifth["id"]]
    assert fifth_row["actions"]["admit"] is False
    capped = await api.post(f"/v1/coach/bookings/{fifth['id']}/admit", headers=keyed(coach), json={})
    assert capped.status_code == 409, capped.text[:300]
    assert capped.json()["error"]["details"]["reason"] == "capacity_max"
