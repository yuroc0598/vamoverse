import re

import httpx

from app.core import db as _db
from app.domains.bookings.service.allocation_holds import expire_holds
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.conftest import business_at


async def test_coach_adds_player_to_every_future_session(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    day = world.in_days(2)
    made = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        priceCents=9000,
        methods=["cash"],
        repeatWeekdays=[world.api_weekday(day)],
        endDate=world.in_days(30),
    )
    ids = await people.session_ids(made["offering"]["id"])
    maya = await world.player("Maya Rao")
    player_id = await people.player_id(maya["userId"])
    intro = await world.lesson(teacher, startTime="07:00")
    intro_id = {"id": await people.session_id(intro["offering"]["id"])}
    first_booking = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": intro_id["id"]})
    assert first_booking.status_code == 201, first_booking.text[:200]
    added = await api.post(f"/v1/coach/sessions/{ids[0]}/players", headers=coach, json={"playerId": player_id, "allFuture": True})
    assert added.json()["added"] == len(ids), added.text[:200]
    mine = await api.get("/v1/bookings", headers=await on_the_phone(maya))
    invited = [b for b in mine.json()["items"] if b["status"] == "invited"]
    assert len(invited) == 1
    declined = await api.post(f"/v1/bookings/{invited[0]['id']}/decline-invite", headers=await on_the_phone(maya), json={})
    assert declined.status_code == 200, declined.text[:200]
    [row] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [invited[0]["id"]])
    assert row["status"] == "declined"


async def test_ended_session_refuses_coach_cancel(api: httpx.AsyncClient) -> None:
    business_at(world.now_utc().strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    teacher, coach = await people.coach()
    made = await world.lesson(teacher, kind="private", capacity=1, audience="all", priceCents=9000, methods=["cash"])
    session = {"id": await people.session_id(made["offering"]["id"])}
    day = world.in_days(7)
    await _db.db.query(
        "UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1",
        [session["id"], world.la_stamp(day, "09:00"), world.la_stamp(day, "10:00")],
    )
    business_at(world.utc_stamp(day, "12:00") + ".000Z")
    refused = await api.post(f"/v1/coach/sessions/{session['id']}/cancel", headers=coach, json={"reason": "Rain"})
    assert refusal(refused)[0:2] == (409, "conflict"), refused.text[:200]
    assert refused.json()["error"]["details"]["reason"] == "session_ended"
    [row] = await _db.db.query("SELECT status FROM sessions WHERE id = $1", [session["id"]])
    assert row["status"] == "scheduled"


async def test_cancelling_the_last_day_cancels_the_signup(api: httpx.AsyncClient) -> None:
    business_at("2026-12-01T00:25:00Z")
    _, coach = await people.coach()
    patched = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis", "takesCash": True})
    assert patched.status_code == 200, patched.text[:200]
    start = world.in_days(10)
    end = world.in_days(14)
    created = await api.post(
        "/v1/host/events",
        headers=coach,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Week Camp",
            "audience": "juniors",
            "methods": ["venmo"],
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "options": [{"label": "Whole camp", "priceCents": 40000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    await api.post(f"/v1/host/events/{event_id}/publish", headers=coach, json={})
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()
    day_ids = [day["id"] for day in detail["days"]]
    option_id = detail["options"][0]["id"]
    parent = await world.player("Dave Kim")
    kid = await world.junior(parent, "Noah Kim", 2016)
    phone = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations", headers=phone, json={"optionId": option_id, "playerId": kid["id"], "photoConsent": True, "method": "venmo"}
    )
    registration_id = made.json()["registration"]["id"]
    for day_id in day_ids[:-1]:
        one = await api.post(f"/v1/registrations/{registration_id}/days/{day_id}/cancel", headers=phone, json={})
        assert one.status_code == 200, one.text[:200]
    last = await api.post(f"/v1/registrations/{registration_id}/days/{day_ids[-1]}/cancel", headers=phone, json={})
    assert last.json()["wholeCancelled"] is True
    [row] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [registration_id])
    assert row["status"] == "cancelled"


async def test_move_targets_skip_busy_and_time_off(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.coach()
    day = world.in_days(3)
    made = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        audience="all",
        priceCents=4000,
        methods=["cash"],
        startTime="09:00",
        repeatWeekdays=[world.api_weekday(day)],
        endDate=world.in_days(30),
    )
    ids = (await people.session_ids(made["offering"]["id"]))[:2]
    free = await world.lesson(teacher, kind="private", capacity=1, audience="all", priceCents=4000, methods=["cash"], startTime="09:00")
    [free_id] = await _db.db.query("SELECT id, starts_at, ends_at FROM sessions WHERE offering_id = $1", [free["offering"]["id"]])
    await _db.db.query(
        "UPDATE sessions SET offering_id = $2, starts_at = starts_at + interval '2 hours', ends_at = ends_at + interval '2 hours' WHERE id = $1",
        [free_id["id"], made["offering"]["id"]],
    )
    player = await world.player()
    phone = await on_the_phone(player)
    booked = await api.post("/v1/bookings", headers=phone, json={"sessionId": ids[0], "method": "cash"})
    booking_id = booked.json()["booking"]["id"]
    other = await world.player("Bea Rao")
    taken = await api.post("/v1/bookings", headers=await on_the_phone(other), json={"sessionId": ids[1], "method": "cash"})
    assert taken.status_code == 201, taken.text[:200]
    assert taken.json()["booking"]["status"] == "confirmed", taken.text[:200]
    busy = await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=phone)
    assert busy.json()["allowed"] is True
    assert ids[1] not in [t["sessionId"] for t in busy.json()["times"]]
    assert free_id["id"] in [t["sessionId"] for t in busy.json()["times"]]
    [shifted] = await _db.db.query("SELECT starts_at, ends_at FROM sessions WHERE id = $1", [free_id["id"]])
    await _db.db.query(
        "INSERT INTO provider_time_off (id, provider_id, starts_at, ends_at, weekly)"
        " VALUES ('blk_1', $1, $2 - interval '1 hour', $3 + interval '1 hour', false)",
        [teacher["providerId"], shifted["starts_at"], shifted["ends_at"]],
    )
    off = await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=phone)
    assert off.json()["allowed"] is True
    assert free_id["id"] not in [t["sessionId"] for t in off.json()["times"]]


async def test_venmo_late_cancel_sends_the_rest_back(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    patched = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis", "takesCash": True})
    assert patched.status_code == 200, patched.text[:200]
    patched = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis", "takesCash": True})
    assert patched.status_code == 200, patched.text[:200]
    soon = await world.lesson(teacher, kind="private", capacity=1, audience="all", priceCents=6000, methods=["venmo"])
    soon_id = {"id": await people.session_id(soon["offering"]["id"])}
    await people.soon(soon_id["id"])
    maya = await world.player("Maya Rao")
    booked = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": soon_id["id"], "method": "venmo"})
    booking_id = booked.json()["booking"]["id"]
    marked = await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers=coach, json={"method": "venmo"})
    assert marked.status_code == 200, marked.text[:200]
    done = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=await on_the_phone(maya), json={})
    assert "Late cancellation (50% fee): Alex sends $30 back by Venmo." in done.json()["summary"]
    [row] = await _db.db.query("SELECT amount_cents FROM refunds_due WHERE booking_id = $1", [booking_id])
    assert row["amount_cents"] == 3000


async def test_late_payment_into_overlap_voids_not_revives(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=coach, json={})
    match = re.search(r"id=(pro_[0-9a-f]+)", connected.text)
    assert match is not None
    assert (await api.post("/api/dev/simulate", json={"action": "connect", "id": match.group(1)})).is_success
    first = await world.lesson(teacher, kind="private", capacity=1, audience="all", priceCents=5000, methods=["card"], startTime="16:00", durationMinutes=60)
    second = await world.lesson(teacher, kind="private", capacity=1, audience="all", priceCents=5000, methods=["card"], startTime="16:30", durationMinutes=60)
    a_id = {"id": await people.session_id(first["offering"]["id"])}
    b_id = {"id": await people.session_id(second["offering"]["id"])}
    a = await on_the_phone(await world.player("Ann Rao"))
    b = await on_the_phone(await world.player("Bea Rao"))
    held = await api.post("/v1/bookings", headers=a, json={"sessionId": b_id["id"]})
    await _db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1", [held.json()["booking"]["id"]])

    await expire_holds(_db.db)
    other = await api.post("/v1/bookings", headers=b, json={"sessionId": a_id["id"]})
    other_match = re.search(r"id=(pay_[0-9a-f]+)", other.json()["checkoutUrl"])
    assert other_match is not None
    assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": other_match.group(1)})).is_success
    held_match = re.search(r"id=(pay_[0-9a-f]+)", held.json()["checkoutUrl"])
    assert held_match is not None
    assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": held_match.group(1)})).is_success
    [row] = await _db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [held.json()["booking"]["id"]])
    assert (row["status"], row["payment_status"]) == ("expired", "due")
    [late] = await _db.db.query("SELECT status FROM payments WHERE booking_id = $1", [held.json()["booking"]["id"]])
    assert late["status"] == "canceled"


async def test_paid_hitting_previews_then_moves_with_override(api: httpx.AsyncClient) -> None:

    business_at(world.now_utc().strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified', offers_hitting = true WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=coach, json={})
    match = re.search(r"id=(pro_[0-9a-f]+)", connected.text)
    assert match is not None
    assert (await api.post("/api/dev/simulate", json={"action": "connect", "id": match.group(1)})).is_success
    h = await world.lesson(teacher, kind="hitting", capacity=1, audience="all", priceCents=9000, methods=["cash"], title="Hitting")
    p = await world.lesson(teacher, kind="private", capacity=1, audience="all", priceCents=9000, methods=["cash"], title="Private P")
    h_id = {"id": await people.session_id(h["offering"]["id"])}
    p_id = {"id": await people.session_id(p["offering"]["id"])}
    day3 = world.in_days(3)
    await _db.db.query(
        "UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1",
        [h_id["id"], world.la_stamp(day3, "11:00"), world.la_stamp(day3, "12:00")],
    )
    await _db.db.query(
        "UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1",
        [p_id["id"], world.la_stamp(day3, "09:30"), world.la_stamp(day3, "10:30")],
    )
    maya = await on_the_phone(await world.player("Maya Rao"))
    zoe = await on_the_phone(await world.player("Zoe Rao"))
    hb = await api.post("/v1/bookings", headers=maya, json={"sessionId": h_id["id"], "method": "cash"})
    await api.post(f"/v1/coach/bookings/{hb.json()['booking']['id']}/mark-paid", headers=coach, json={"method": "cash"})
    await api.post("/v1/bookings", headers=zoe, json={"sessionId": p_id["id"], "method": "cash"})
    body = {"date": world.in_days(3), "startTime": "09:15"}
    preview = await api.post(f"/v1/coach/sessions/{h_id['id']}/move-preview", headers=coach, json=body)
    assert refusal(preview)[0:2] == (409, "conflict"), preview.text[:200]
    allowed = await api.post(f"/v1/coach/sessions/{h_id['id']}/move-preview", headers=coach, json={**body, "allowOverlap": True})
    assert allowed.status_code == 200, allowed.text[:200]
    done = await api.post(f"/v1/coach/sessions/{h_id['id']}/move", headers=coach, json={**body, "allowOverlap": True})
    assert done.json()["moved"] is True, done.text[:200]
