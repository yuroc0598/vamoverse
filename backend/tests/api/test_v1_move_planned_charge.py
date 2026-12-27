from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any
from uuid import uuid4

import httpx

from app.core import clock, db
from app.domains.bookings.service.move_money import if_moves_for
from app.domains.bookings.service.settling import charge_day_before
from app.domains.settlement.service.settlement import process_charges
from tests import world
from tests.api.people import on_the_phone


async def _coach() -> Any:
    teacher = await world.coach("Move Maria")
    assert teacher["providerId"] is not None
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_test_move', charges_enabled = true, safety_status = 'verified', "
        "cancel_window_hours = 24, late_cancel_fee_pct = 0 WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _saved_card(payer: Any, tag: str) -> None:
    await db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES ($1, $2, 'dev', 'visa', '4242', true)",
        [f"pm_move_{tag}", payer["userId"]],
    )


async def _booked_card(api: httpx.AsyncClient, teacher: Any, parent: Any, junior: Any) -> tuple[str, str]:
    lesson = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        priceCents=9000,
        methods=["card"],
        cardTiming="day_before",
        audience="all",
        startDate=world.in_days(6),
        repeatWeekdays=[0, 1, 2, 3, 4, 5, 6],
    )
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at DESC, id DESC LIMIT 1", [lesson["offering"]["id"]])
    made = await world.booked(parent, srow["id"], playerIds=[junior["id"]], method="card")
    bid = made["booking"]["id"]
    setup = await db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND purpose = 'card_setup'", [bid])
    if setup:
        done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": setup[0]["id"]})
        assert done.status_code == 200, done.text[:300]
    [row] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [bid])
    assert (row["status"], row["payment_status"]) == ("confirmed", "due")
    return bid, srow["id"]


async def _terms(booking_id: str, hours_out: int) -> dict[str, Any]:
    [row] = await db.db.query(
        'SELECT id, status, pay_method AS "payMethod", card_timing AS "cardTiming", payment_status AS "paymentStatus", price_cents AS "priceCents" '
        "FROM bookings WHERE id = $1",
        [booking_id],
    )
    return await if_moves_for(db.db, dict(row), {"timezone": "UTC"}, clock.business_now() + timedelta(hours=hours_out))


async def test_planned_charge_terms_without_row(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    parent = await world.player("Maya Move")
    junior = await world.junior(parent, "Maya Junior", 2016)
    bid, _ = await _booked_card(api, teacher, parent, junior)
    assert await db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND mode = 'off_session'", [bid]) == []
    late = await _terms(bid, 22)
    assert (late["chargeAt"], late["chargedAtOnce"]) == (None, True)
    early = await _terms(bid, 48)
    assert early["chargedAtOnce"] is False and early["chargeAt"] is not None
    await db.db.query("UPDATE bookings SET pay_method = 'venmo', card_timing = NULL WHERE id = $1", [bid])
    cashless = await _terms(bid, 22)
    assert (cashless["chargeAt"], cashless["chargedAtOnce"]) == (None, False)
    await db.db.query("UPDATE bookings SET pay_method = 'card', card_timing = 'day_before', payment_status = 'paid' WHERE id = $1", [bid])
    paid = await _terms(bid, 22)
    assert (paid["chargeAt"], paid["chargedAtOnce"]) == (None, False)


def _new(headers: dict[str, str]) -> dict[str, str]:
    return {**headers, "Idempotency-Key": uuid4().hex}


async def _ask(api: httpx.AsyncClient, phone: dict[str, str], booking_id: str, want_late: bool) -> tuple[str, dict[str, Any]]:
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=phone)).json()
    now = clock.business_now()
    if want_late:
        picked = next(t for t in targets["times"] if timedelta(0) < datetime.fromisoformat(t["startsAt"]) - now < timedelta(hours=24))
    else:
        picked = next(t for t in targets["times"] if datetime.fromisoformat(t["startsAt"]) - now > timedelta(hours=30))
    asked = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=_new(phone),
        json={"version": targets["version"], "time": picked["ref"], "reasonKey": "work_school", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:300]
    return asked.json()["changeId"], picked


async def _pin_before_session(booking_id: str, hours: int) -> None:
    [srow] = await db.db.query("SELECT s.starts_at FROM sessions s JOIN bookings b ON b.session_id = s.id WHERE b.id = $1", [booking_id])
    pin_at = srow["starts_at"] - timedelta(hours=hours)
    assert pin_at > clock.business_now()
    clock.pin(pin_at)


async def _accept(api: httpx.AsyncClient, coach: dict[str, str], change_id: str) -> None:
    thread = (await api.get("/v1/todo/thread", headers=coach)).json()
    [item] = [i for i in thread["open"] if i["id"] == f"move_ask:{change_id}"]
    accept = next(a for a in item["actions"] if a["key"] == "accept")
    done = await api.post(accept["request"]["path"], headers=_new(coach), json=accept["request"]["body"])
    assert done.status_code == 200, done.text[:300]


async def _succeeded(booking_id: str) -> list[Any]:
    return await db.db.query(
        "SELECT amount_cents, processing_fee_cents FROM payments WHERE booking_id = $1 AND status = 'succeeded' AND amount_cents > 0", [booking_id]
    )


async def test_accept_in_time_charges_day_before(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    parent = await world.player("Maya Move")
    junior = await world.junior(parent, "Maya Junior", 2016)
    phone, coach = await on_the_phone(parent), await on_the_phone(teacher)
    await _saved_card(parent, "early")
    bid, _sid = await _booked_card(api, teacher, parent, junior)
    await _pin_before_session(bid, 70)
    try:
        change_id, picked = await _ask(api, phone, bid, False)
        new_starts = datetime.fromisoformat(picked["startsAt"])
        await _accept(api, coach, change_id)
    finally:
        clock.pin(None)
    assert await _succeeded(bid) == []
    [row] = await db.db.query("SELECT payment_status FROM bookings WHERE id = $1", [bid])
    assert row["payment_status"] == "due"
    clock.pin(new_starts - timedelta(hours=23))
    try:
        await charge_day_before(db.db, [bid])
        [payment] = await db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending'", [bid])
        assert await process_charges(db.db, [payment["id"]]) == 1
    finally:
        clock.pin(None)
    done = await _succeeded(bid)
    assert len(done) == 1 and done[0]["amount_cents"] + done[0]["processing_fee_cents"] == 9300
    [row] = await db.db.query("SELECT payment_status FROM bookings WHERE id = $1", [bid])
    assert row["payment_status"] == "paid"


async def test_accept_late_charges_once_right_away(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    parent = await world.player("Maya Move")
    junior = await world.junior(parent, "Maya Junior", 2016)
    phone, coach = await on_the_phone(parent), await on_the_phone(teacher)
    await _saved_card(parent, "late")
    bid, _sid = await _booked_card(api, teacher, parent, junior)
    await _pin_before_session(bid, 70)
    try:
        change_id, _picked = await _ask(api, phone, bid, True)
        await _accept(api, coach, change_id)
    finally:
        clock.pin(None)
    done = await _succeeded(bid)
    assert len(done) == 1 and done[0]["amount_cents"] + done[0]["processing_fee_cents"] == 9300
    [row] = await db.db.query("SELECT payment_status FROM bookings WHERE id = $1", [bid])
    assert row["payment_status"] == "paid"
    planned = await db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending'", [bid])
    assert planned == []
    change_id2, _picked2 = await _ask(api, phone, bid, False)
    await _accept(api, coach, change_id2)
    assert len(await _succeeded(bid)) == 1


async def test_accept_without_card_leaves_bill_due(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    parent = await world.player("Maya Move")
    junior = await world.junior(parent, "Maya Junior", 2016)
    phone, coach = await on_the_phone(parent), await on_the_phone(teacher)
    bid, _sid = await _booked_card(api, teacher, parent, junior)
    await db.db.query("DELETE FROM payment_methods WHERE user_id = $1", [parent["userId"]])
    await _pin_before_session(bid, 70)
    try:
        change_id, _picked = await _ask(api, phone, bid, True)
        await _accept(api, coach, change_id)
    finally:
        clock.pin(None)
    assert await _succeeded(bid) == []
    [row] = await db.db.query("SELECT payment_status FROM bookings WHERE id = $1", [bid])
    assert row["payment_status"] == "failed"
