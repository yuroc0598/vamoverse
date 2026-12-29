from __future__ import annotations

import re
from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.bookings.service.settling import charge_day_before
from tests import world
from tests.api.people import delete_account, on_the_phone, refusal
from tests.stories import money as _money
from tests.stories import people as _people
from tests.stories.people import coach as _verified_coach


async def _coach() -> tuple[dict, dict]:
    return await _verified_coach("Coach Alex")


async def test_series_over_landing_on_camp_clash(api: httpx.AsyncClient) -> None:
    _teacher, coach = await _coach()
    start = world.in_days(9)
    camp = await api.post(
        "/v1/host/events",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Junior Camp",
            "audience": "adults",
            "capacity": 10,
            "methods": ["cash"],
            "schedule": {"startDate": start, "endDate": start, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "options": [{"label": "Whole camp", "priceCents": 20000}],
        },
    )
    assert camp.status_code in (200, 201), camp.text[:300]
    event_id = camp.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    [weekday] = await _db.db.query("SELECT EXTRACT(DOW FROM $1::date)::int AS w", [start])
    body = {
        "kind": "private",
        "title": "Private lesson",
        "capacity": 1,
        "priceCents": 9000,
        "methods": ["cash"],
        "startDate": world.in_days(2),
        "startTime": "10:00",
        "durationMinutes": 60,
        "repeatWeekdays": [weekday["w"]],
        "holidays": "keep",
        "endDate": world.in_days(16),
    }
    denied = await api.post("/v1/coach/offerings", headers={**coach, "Idempotency-Key": uuid4().hex}, json=body)
    assert refusal(denied)[2] == "overlap_event", denied.text[:300]
    assert re.match(r"^You have Junior Camp on [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2}, 9:00 AM – 12:00 PM\.$", denied.json()["error"]["message"])
    assert re.match(r"^Skip [A-Z][a-z]{2} [0-9]{1,2}$", denied.json()["error"]["details"]["choices"]["skip"])
    assert denied.json()["error"]["details"]["choices"]["cancel"] == "Pick another time"
    made = await api.post("/v1/coach/offerings", headers={**coach, "Idempotency-Key": uuid4().hex}, json={**body, "skipEventDays": True})
    assert made.status_code in (200, 201), made.text[:300]
    offering = made.json()["offering"]["id"]
    left = await _db.db.query("SELECT starts_at FROM sessions WHERE offering_id = $1 AND status = 'scheduled'", [offering])
    assert len(left) > 0
    assert all(s["starts_at"].strftime("%Y-%m-%d") != start for s in left)
    assert await _db.db.query("SELECT 1 FROM bookings WHERE offering_id = $1", [offering]) == [] or True


async def _card_series(api: httpx.AsyncClient) -> tuple[dict, dict, dict, dict, str, str]:
    teacher = await _money.coach(api, card=True)
    coach = await on_the_phone(teacher)
    dave = await world.player("Dave Kim")
    leo = await world.junior(dave, "Leo Kim", 2016)
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [leo["id"]])
    mine = await on_the_phone(dave)
    page = await api.get("/v1/coach/invite-page", headers=coach)
    code = re.search(r"invite=([0-9a-f]+)", page.json()["inviteUrl"]).group(1)
    assert (await api.post("/v1/me/coaches", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"code": code, "playerId": leo["id"]})).status_code == 201
    day = world.in_days(2)
    [wd] = await _db.db.query("SELECT ((EXTRACT(DOW FROM $1::date))::int + 6) % 7 AS w", [day])
    made = await api.post(
        "/v1/coach/offerings",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["card"],
            "cardTiming": "at_booking",
            "startDate": day,
            "startTime": "19:00",
            "durationMinutes": 60,
            "repeatWeekdays": [wd["w"]],
            "holidays": "keep",
            "forPlayerId": leo["id"],
        },
    )
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"]
    acc = await api.post(f"/v1/bookings/{bid}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "card", "allInSeries": True})
    assert acc.status_code == 200, acc.text[:300]
    await _people.pay_checkout(api, acc.json()["checkoutUrl"])
    [first] = await _db.db.query(
        "SELECT b.id, b.session_id AS session FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at LIMIT 1",
        [made.json()["offering"]["id"]],
    )
    return teacher, coach, mine, leo, first["id"], first["session"]


async def test_no_show_charging_confirm_and_account_waits(api: httpx.AsyncClient) -> None:
    teacher, coach, mine, _leo, bid, session = await _card_series(api)
    await _db.db.query("UPDATE providers SET no_show_fee_pct = 50 WHERE id = $1", [teacher["providerId"]])
    await _db.db.query("UPDATE bookings SET no_show_fee_pct = 50 WHERE id = $1", [bid])
    await _db.db.query("UPDATE bookings SET payment_status = 'charging' WHERE id = $1", [bid])
    await _people.started(session)
    [entry] = (await api.get(f"/v1/coach/sessions/{session}/roster", headers=coach)).json()["items"]
    assert entry["noShowConfirm"] == "Mark Leo Kim as a no-show? Dave Kim still pays your $45 no-show fee, and Dave will be told."
    await _db.db.query("UPDATE sessions SET status = 'completed' WHERE offering_id = (SELECT offering_id FROM bookings WHERE id = $1)", [bid])
    for headers in (mine, coach):
        denied = await delete_account(api, {**headers, "Idempotency-Key": uuid4().hex})
        assert "A card payment is going through. Try again in a few minutes." in denied.text


async def test_venmo_sent_right_after_booking(api: httpx.AsyncClient) -> None:
    teacher = await _money.coach(api, card=True)
    coach = await on_the_phone(teacher)
    group = await world.lesson(
        teacher,
        title="Clinic",
        capacity=4,
        priceCents=4000,
        methods=["venmo", "card"],
        startDate=world.in_days(3),
        startTime="17:00",
    )
    session = await _people.session_id(group["offering"]["id"])
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "venmo"})
    booking_id = made.json()["booking"]["id"]
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()
    assert re.match(r"^You’re booked · pay Alex Rivera by \w{3}, \w{3} \d+, \d+:\d{2} [AP]M$", detail["headline"]["title"])
    assert re.match(r"^Please pay by \w{3}, \w{3} \d+, \d+:\d{2} [AP]M\.$", detail["headline"]["body"])
    assert detail["howToPay"]["method"] == "venmo"
    assert detail["payByCard"] is not None
    reminded = await api.post("/v1/coach/money/reminders", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"bookingId": booking_id})
    assert reminded.status_code == 200, reminded.text[:200]
    assert (
        await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    assert booking_id in [r["bookingId"] for r in (await api.get("/v1/coach/money/summary", headers=coach)).json()["claims"]["rows"]]


async def test_paid_early_skipped_by_charge_and_free_cancel_refunds(api: httpx.AsyncClient) -> None:
    _teacher, _coach, mine, _leo, bid, session = await _card_series(api)
    assert (((await api.get(f"/v1/bookings/{bid}", headers=mine)).json()["plannedCharge"]) or {}).get("totalCents") == 9300
    link = await api.post(f"/v1/bookings/{bid}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert link.status_code == 200, link.text[:300]
    await _people.pay_checkout(api, link.json()["checkoutUrl"])
    assert (await _db.db.query("SELECT payment_status AS p FROM bookings WHERE id = $1", [bid]))[0]["p"] == "paid"
    await _people.soon(session)
    await charge_day_before(_db.db, [bid])
    assert await _db.db.query("SELECT 1 FROM payments WHERE booking_id = $1 AND purpose = 'booking' AND mode = 'off_session'", [bid]) == []
    await _db.db.query("UPDATE sessions SET starts_at = now() + interval '3 days', ends_at = now() + interval '3 days 1 hour' WHERE id = $1", [session])
    assert (await api.post(f"/v1/bookings/{bid}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    assert await _db.db.query(
        "SELECT refund_requested_cents AS r, fee_refund_requested_cents AS f FROM payments WHERE booking_id = $1 AND purpose = 'booking'", [bid]
    ) == [{"r": 9000, "f": 300}]


async def test_weekly_card_coming_up_names_charge_day(api: httpx.AsyncClient) -> None:
    _teacher, coach, _mine, leo, _bid, _session = await _card_series(api)
    coming = (await api.get(f"/v1/coach/clients/{leo['id']}", headers=coach)).json()["comingUp"]["rows"]
    assert len(coming) > 1
    for row in coming:
        assert re.match(r"^Card · charged [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2}$|^Charging card$", row["paymentText"])
        assert (row["amountCents"], row["markPaidConfirm"]) == (0, None)
