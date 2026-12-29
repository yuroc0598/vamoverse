from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.settlement.service.settlement import process_charges
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people


async def _claimed(api: httpx.AsyncClient, sent_cents: int | None = 2000) -> tuple[dict, dict, str, str]:
    coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    group = await world.lesson(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo", "card"], cardTiming="at_booking")
    session = {"id": await people.session_id(group["offering"]["id"])}
    maya = await world.player("Maya Chen")
    made = await people.book(api, maya, session["id"], method="venmo")
    booking_id = made["booking"]["id"]
    assert (
        await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    if sent_cents is not None:
        await _db.db.query("UPDATE bookings SET sent_cents = $2 WHERE id = $1", [booking_id, sent_cents])
    return coach, maya, session["id"], booking_id


async def _line(api: httpx.AsyncClient, maya: dict, booking_id: str) -> dict | None:
    body = (await api.get("/v1/payments/to-pay", headers=await on_the_phone(maya))).json()
    items = (body or {}).get("items", [])
    return next((i for i in items if i.get("bookingId") == booking_id), None)


async def _clear(booking_id: str) -> None:
    await _db.db.query(
        "UPDATE bookings SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0, not_received_at = now() WHERE id = $1", [booking_id]
    )


async def test_part_claim_to_pay_rest_no_card(api: httpx.AsyncClient) -> None:
    _coach, maya, _session, booking_id = await _claimed(api)
    line = await _line(api, maya, booking_id)
    assert line is not None and line["amountCents"] == 4000
    assert (line["howText"], line["dueText"]) == ("Pay Alex by Venmo", "Waiting for Alex to confirm your $20")
    page = (await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(maya))).json()
    assert page["payByCard"] is None and page["canPayBalance"] is False
    denied = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex})
    assert refusal(denied)[2] == "claim_pending", denied.text[:200]


async def test_full_claim_waits_counts_nothing(api: httpx.AsyncClient) -> None:
    _coach, maya, _session, booking_id = await _claimed(api, sent_cents=None)
    line = await _line(api, maya, booking_id)
    assert line is not None and line["amountCents"] == 0 and line["waiting"] is True
    assert line["dueText"] == "Waiting for Alex to confirm your $60"
    topay = (await api.get("/v1/payments/to-pay", headers=await on_the_phone(maya))).json()
    assert (topay["title"], topay["totalCents"], topay["count"]) == ("Nothing to pay now", 0, 0)
    assert (await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(maya))).json()["payByCard"] is None
    denied = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex})
    assert refusal(denied)[2] == "claim_pending", denied.text[:200]


async def test_not_yet_owed_again_card_pays_all(api: httpx.AsyncClient) -> None:
    _coach, maya, _session, booking_id = await _claimed(api)
    await _clear(booking_id)
    assert (await _line(api, maya, booking_id))["amountCents"] == 6000
    page = (await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(maya))).json()
    assert page["payByCard"]["amountCents"] == 6000
    assert page["payByCard"]["totalCents"] == page["payByCard"]["amountCents"] + page["payByCard"]["processingFeeCents"]
    link = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex})
    assert link.status_code == 200, link.text[:200]
    [row] = await _db.db.query("SELECT amount_cents AS a, processing_fee_cents AS f FROM payments WHERE booking_id = $1 AND status = 'pending'", [booking_id])
    assert (row["a"], row["f"]) == (6000, page["payByCard"]["processingFeeCents"])
    await people.pay_checkout(api, link.json()["checkoutUrl"])
    [paid] = await _db.db.query("SELECT payment_status AS s FROM bookings WHERE id = $1", [booking_id])
    assert paid["s"] == "paid"
    assert await _line(api, maya, booking_id) is None


async def test_got_it_nothing_owed(api: httpx.AsyncClient) -> None:
    coach, maya, _session, booking_id = await _claimed(api, sent_cents=None)
    assert (
        await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    assert await _line(api, maya, booking_id) is None
    [paid] = await _db.db.query("SELECT payment_status AS s FROM bookings WHERE id = $1", [booking_id])
    assert paid["s"] == "paid_external"


async def test_rain_out_part_claim_leftover(api: httpx.AsyncClient) -> None:
    coach, _maya, session_id, booking_id = await _claimed(api)
    await _db.db.query("UPDATE bookings SET sent_back_cents = 500 WHERE id = $1", [booking_id])
    gone = await api.post(f"/v1/coach/sessions/{session_id}/cancel", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reason": "Rain"})
    assert gone.status_code == 200, gone.text[:200]
    [check] = await _db.db.query("SELECT back_cents AS back FROM claim_checks WHERE booking_id = $1", [booking_id])
    assert check["back"] == 1500


async def test_camp_claim_then_not_yet_card_pays(api: httpx.AsyncClient) -> None:
    _coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    made = await world.camp(
        teacher,
        title="Winter Camp",
        audience="adults",
        methods=["venmo", "card"],
        capacity=10,
        schedule={"startDate": world.in_days(20), "endDate": world.in_days(21), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        options=[{"label": "Whole camp", "priceCents": 30000}],
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1", [event_id])
    maya = await world.player("Maya Chen")
    player = {"id": await people.player_id(maya["userId"])}
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"entries": [{"playerId": player["id"], "optionId": option["id"]}], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    [reg] = signed.json()["registrations"]
    assert (
        await api.post(
            f"/v1/registrations/{reg['id']}/mark-sent", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"}
        )
    ).status_code == 200
    await _db.db.query("UPDATE event_registrations SET sent_cents = 10000 WHERE id = $1", [reg["id"]])
    [item] = (await api.get("/v1/payments/to-pay", headers=await on_the_phone(maya))).json()["items"]
    assert (item["amountCents"], item["dueText"]) == (20000, "Waiting for Alex to confirm your $100")
    denied = await api.post(f"/v1/registrations/{reg['id']}/pay-balance", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex})
    assert refusal(denied)[2] == "claim_pending", denied.text[:200]
    await _db.db.query(
        "UPDATE event_registrations SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0, not_received_at = now() WHERE id = $1",
        [reg["id"]],
    )
    link = await api.post(f"/v1/registrations/{reg['id']}/pay-balance", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex})
    assert link.status_code == 200, link.text[:200]
    [row] = await _db.db.query("SELECT amount_cents AS a FROM payments WHERE registration_id = $1 AND status = 'pending'", [reg["id"]])
    assert row["a"] == 30000
    await people.pay_checkout(api, link.json()["checkoutUrl"])
    [paid] = await _db.db.query("SELECT payment_status AS s FROM event_registrations WHERE id = $1", [reg["id"]])
    assert paid["s"] == "paid"


async def test_claim_mark_paid_close_open_checkout(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    group = await world.lesson(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo", "card"], cardTiming="at_booking")
    session = {"id": await people.session_id(group["offering"]["id"])}
    maya = await world.player("Maya Chen")
    made = await people.book(api, maya, session["id"], method="venmo")
    booking_id = made["booking"]["id"]
    mine = await on_the_phone(maya)
    assert (await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex})).status_code == 200
    [one] = await _db.db.query("SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'pending'", [booking_id])
    assert one is not None
    blocked = await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert refusal(blocked)[0:3] == (409, "conflict", "card_checkout_pending"), blocked.text[:200]
    assert (await _db.db.query("SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'pending'", [booking_id])) != []
    assert (
        await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    assert await _db.db.query("SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'pending'", [booking_id]) == []


async def test_not_yet_then_new_page_then_mark_paid(api: httpx.AsyncClient) -> None:
    coach, maya, _session, booking_id = await _claimed(api)
    mine = await on_the_phone(maya)
    await _clear(booking_id)
    assert (await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex})).status_code == 200
    assert (
        await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    assert await _db.db.query("SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'pending'", [booking_id]) == []


async def test_mark_paid_takes_only_offered_ways(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    venmo_only = await world.lesson(teacher, title="Venmo Clinic", capacity=4, priceCents=3000, methods=["venmo"])
    session_a = {"id": await people.session_id(venmo_only["offering"]["id"])}
    card_only = await world.lesson(teacher, title="Card Clinic", capacity=4, priceCents=3000, methods=["card"], cardTiming="after_session", startTime="08:00")
    session_b = {"id": await people.session_id(card_only["offering"]["id"])}
    maya = await world.player("Maya Chen")
    first = await people.book(api, maya, session_a["id"], method="venmo")
    denied = await api.post(
        f"/v1/coach/bookings/{first['booking']['id']}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"method": "cash"}
    )
    assert refusal(denied)[2] == "method_not_accepted", denied.text[:200]
    assert (
        await api.post(f"/v1/coach/bookings/{first['booking']['id']}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    ).status_code == 200
    second = await people.book(api, maya, session_b["id"], method="card")
    await _db.db.query("UPDATE bookings SET status = 'confirmed', payment_status = 'due' WHERE id = $1", [second["booking"]["id"]])
    only = await api.post(f"/v1/coach/bookings/{second['booking']['id']}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert refusal(only)[2] == "card_only", only.text[:200]


async def test_no_show_page_after_attended_paid(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    await _db.db.query("UPDATE providers SET no_show_fee_pct = 50 WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo", "card"], cardTiming="at_booking")
    session = {"id": await people.session_id(group["offering"]["id"])}
    maya = await world.player("Maya Chen")
    made = await people.book(api, maya, session["id"], method="venmo")
    booking_id = made["booking"]["id"]
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    assert (await api.put(f"/v1/coach/bookings/{booking_id}/attendance", headers=coach, json={"outcome": "no_show"})).status_code == 200
    link = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex})
    assert link.status_code == 200, link.text[:200]
    assert (await api.put(f"/v1/coach/bookings/{booking_id}/attendance", headers=coach, json={"outcome": "attended"})).status_code == 200
    [page] = await _db.db.query("SELECT status FROM payments WHERE booking_id = $1 AND mode = 'checkout' ORDER BY created_at", [booking_id])
    assert page["status"] == "pending"
    await people.pay_checkout(api, link.json()["checkoutUrl"])
    [row] = await _db.db.query("SELECT payment_status AS s, COALESCE(balance_due_cents, price_cents) AS owed FROM bookings WHERE id = $1", [booking_id])
    assert (row["s"], row["owed"]) == ("due", 6000)
    [paid] = await _db.db.query("SELECT amount_cents AS a, refund_requested_cents AS r FROM payments WHERE booking_id = $1 AND mode = 'checkout'", [booking_id])
    assert (paid["a"], paid["r"]) == (3000, 0)


async def test_open_page_closed_by_no_show_late_paid_released(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    await _db.db.query("UPDATE providers SET no_show_fee_pct = 50 WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo", "card"], cardTiming="at_booking")
    session = {"id": await people.session_id(group["offering"]["id"])}
    maya = await world.player("Maya Chen")
    made = await people.book(api, maya, session["id"], method="venmo")
    booking_id = made["booking"]["id"]
    link = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex})
    assert link.status_code == 200, link.text[:200]
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    assert (await api.put(f"/v1/coach/bookings/{booking_id}/attendance", headers=coach, json={"outcome": "no_show"})).status_code == 200
    [page] = await _db.db.query("SELECT status FROM payments WHERE booking_id = $1 AND mode = 'checkout' ORDER BY created_at", [booking_id])
    assert page["status"] == "canceled"
    await _db.db.query("UPDATE payments SET status = 'pending' WHERE booking_id = $1 AND mode = 'checkout'", [booking_id])
    await people.pay_checkout(api, link.json()["checkoutUrl"])
    [row] = await _db.db.query("SELECT payment_status AS s, balance_due_cents AS owed FROM bookings WHERE id = $1", [booking_id])
    assert (row["s"], row["owed"]) == ("due", 3000)
    [refund] = await _db.db.query("SELECT status, refund_requested_cents AS r FROM payments WHERE booking_id = $1 AND mode = 'checkout'", [booking_id])
    assert (refund["status"], refund["r"]) == ("canceled", 0)


async def test_day_before_skipped_while_sent_open(api: httpx.AsyncClient) -> None:

    _coach = await people.card_coach(api, name="Coach Alex")
    teacher = await people.teacher("Coach Alex")
    group = await world.lesson(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo", "card"], cardTiming="after_session")
    session = {"id": await people.session_id(group["offering"]["id"])}
    maya = await world.player("Maya Chen")
    made = await people.book(api, maya, session["id"], method="card")
    booking_id = made["booking"]["id"]
    await people.pay_checkout(api, made["checkoutUrl"])
    await _db.db.query(
        "UPDATE bookings SET status = 'confirmed', payment_status = 'due', card_timing = 'day_before',"
        " sent_method = 'venmo', sent_at = now(), sent_cents = price_cents WHERE id = $1",
        [booking_id],
    )
    await _db.db.query("UPDATE sessions SET starts_at = now() + interval '5 hours', ends_at = now() + interval '6 hours' WHERE id = $1", [session["id"]])
    effects = await process_charges(_db.db)
    assert effects == 0
    assert await _db.db.query("SELECT 1 FROM payments WHERE booking_id = $1 AND purpose = 'booking' AND mode = 'off_session'", [booking_id]) == []


async def test_expired_hold_released_by_todo(api: httpx.AsyncClient) -> None:
    _coach = await people.card_coach(api, name="Coach Alex")
    teacher = await people.teacher("Coach Alex")
    group = await world.lesson(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["card"], cardTiming="at_booking")
    session = {"id": await people.session_id(group["offering"]["id"])}
    maya = await world.player("Maya Chen")
    made = await people.book(api, maya, session["id"], method="card")
    booking_id = made["booking"]["id"]
    await _db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1", [booking_id])
    listed = await api.get("/v1/todo", headers=await on_the_phone(maya))
    assert listed.status_code == 200, listed.text[:200]
    [status] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert status["status"] == "expired"


async def test_not_yet_back_in_to_pay(api: httpx.AsyncClient) -> None:
    _coach, maya, _session, booking_id = await _claimed(api, sent_cents=None)
    assert (await api.get("/v1/todo", headers=await on_the_phone(maya))).json()["cards"] == []
    await _clear(booking_id)
    line = await _line(api, maya, booking_id)
    assert line is not None and line["amountCents"] == 6000 and line["waiting"] is False
    assert line["howText"] == "Pay Alex by Venmo"
    cards = (await api.get("/v1/todo", headers=await on_the_phone(maya))).json()["cards"]
    card = next(c for c in cards if c["kind"] == "pay" and booking_id in c["path"])
    assert "You need to pay Alex $60 for Clinic on" in card["text"]
    assert "Maya" not in card["text"]
    assert (await api.get("/v1/payments/to-pay", headers=await on_the_phone(maya))).json()["totalCents"] == 6000


async def test_open_claim_rows_offer_got_it(api: httpx.AsyncClient) -> None:
    coach, maya, session_id, booking_id = await _claimed(api, sent_cents=None)
    [entry] = (await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=coach)).json()["items"]
    assert entry["markPaidLabel"] == "Got it"
    await _clear(booking_id)
    [after] = (await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=coach)).json()["items"]
    assert after["markPaidLabel"] == "Mark paid"
    assert after["paymentText"].endswith(" · Not arrived yet")
    coming = (await api.get("/v1/coach/money/summary", headers=coach)).json()["comingUp"]["rows"]
    assert next(o for o in coming if o.get("bookingId") == booking_id)["markPaidLabel"] == "Mark paid"
    assert (await _line(api, maya, booking_id))["note"] == "Alex says it hasn’t arrived"


async def test_declined_card_lesson_money_offers_ways(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api, name="Coach Alex")
    teacher = await people.teacher("Coach Alex")
    group = await world.lesson(teacher, kind="private", title="Private", capacity=1, priceCents=9000, methods=["card"], cardTiming="after_session")
    session = {"id": await people.session_id(group["offering"]["id"])}
    maya = await world.player("Maya Chen")
    made = await people.book(api, maya, session["id"], method="card")
    await people.pay_checkout(api, made["checkoutUrl"])
    await _db.db.query("UPDATE payment_methods SET id = id || '_declined' WHERE user_id = $1", [maya["userId"]])
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    late = await api.put(f"/v1/coach/bookings/{made['booking']['id']}/attendance", headers=coach, json={"outcome": "attended"})
    assert late.status_code == 200, late.text[:200]
    [failed] = await _db.db.query("SELECT payment_status AS s FROM bookings WHERE id = $1", [made["booking"]["id"]])
    assert failed["s"] == "failed"
    [row] = (await api.get("/v1/coach/money/summary", headers=coach)).json()["owed"]
    assert row["bookingId"] == made["booking"]["id"]
    assert row["markPaidMethods"] == ["venmo", "zelle", "cash"]


async def test_declined_card_camp_money_offers_ways(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api, name="Coach Alex")
    teacher = await people.teacher("Coach Alex")
    made = await world.camp(
        teacher,
        title="Winter Camp",
        audience="adults",
        methods=["card"],
        capacity=10,
        schedule={"startDate": world.in_days(20), "endDate": world.in_days(21), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        options=[{"label": "Whole camp", "priceCents": 30000}],
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1", [event_id])
    maya = await world.player("Maya Chen")
    player = {"id": await people.player_id(maya["userId"])}
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"entries": [{"playerId": player["id"], "optionId": option["id"]}], "photoConsent": True, "method": "card"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    [reg] = signed.json()["registrations"]
    await _db.db.query("UPDATE event_registrations SET status = 'confirmed', payment_status = 'failed', hold_expires_at = NULL WHERE id = $1", [reg["id"]])
    [row] = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach)).json()["items"]
    assert row["markPaidMethods"] == ["venmo", "zelle", "cash"]
    [owed] = (await api.get("/v1/coach/money/summary", headers=coach)).json()["owedEvents"]
    assert owed["registrationId"] == reg["id"]
    assert owed["markPaidMethods"] == ["venmo", "zelle", "cash"]


async def test_switch_to_venmo_kills_card_page(api: httpx.AsyncClient) -> None:
    _coach = await people.card_coach(api, name="Coach Alex")
    teacher = await people.teacher("Coach Alex")
    group = await world.lesson(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo", "card"], cardTiming="at_booking")
    session = {"id": await people.session_id(group["offering"]["id"])}
    maya = await world.player("Maya Chen")
    made = await people.book(api, maya, session["id"], method="venmo")
    booking_id = made["booking"]["id"]
    assert (await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex})).status_code == 200
    switched = await api.put(f"/v1/bookings/{booking_id}/pay-method", headers=await on_the_phone(maya), json={"method": "venmo"})
    assert switched.status_code == 200, switched.text[:200]
    [page] = await _db.db.query("SELECT status FROM payments WHERE booking_id = $1 AND mode = 'checkout'", [booking_id])
    assert page["status"] == "canceled"
