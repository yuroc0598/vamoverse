from __future__ import annotations

import asyncio

from app.core import db
from app.domains.payments.service.order_settle import settle_order_sent
from app.domains.payments.service.purposes import freeze_payment_purpose, get_payment_purpose
from tests import world


async def _camp_order(database: db.Db) -> str:
    teacher = await world.coach()
    await database.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    person = await world.player()
    camp = await world.camp(teacher, methods=["venmo"], options=[{"label": "Whole camp", "priceCents": 30000}])
    signed = await world.registered(person, camp)
    [order] = await database.query("SELECT order_id AS id FROM event_registrations WHERE id = $1", [signed["registration"]["id"]])
    assert signed["registration"]["id"] is not None
    assert order["id"] is None
    await database.query(
        "INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id, pay_method) VALUES ('ord_pur', $1, $2, 'event', 'req_purposes_1', 'venmo')",
        [person["userId"], teacher["providerId"]],
    )
    await database.query("UPDATE event_registrations SET order_id = $2 WHERE id = $1", [signed["registration"]["id"], "ord_pur"])
    return "ord_pur"


async def test_report_freezes_days_move_keeps_report(database: db.Db) -> None:
    order_id = await _camp_order(database)
    order = {"id": order_id, "kind": "event", "payerUserId": "x", "providerId": "y", "payMethod": "venmo"}
    await settle_order_sent(database, order, "venmo")
    frozen = await get_payment_purpose(database, order_id=order_id)
    assert frozen is not None
    assert len(frozen["sessions"]) > 0
    first_days = [s["day"] for s in frozen["sessions"]]
    await database.query("UPDATE event_days SET date = date + 30, starts_at = starts_at + interval '30 days', ends_at = ends_at + interval '30 days'")
    again = await get_payment_purpose(database, order_id=order_id)
    assert again is not None
    assert [s["day"] for s in again["sessions"]] == first_days


async def test_unpaid_follows_move_then_freezes_new(database: db.Db) -> None:
    order_id = await _camp_order(database)
    assert await get_payment_purpose(database, order_id=order_id) is None
    await database.query("UPDATE event_days SET date = date + 30, starts_at = starts_at + interval '30 days', ends_at = ends_at + interval '30 days'")
    order = {"id": order_id, "kind": "event", "payerUserId": "x", "providerId": "y", "payMethod": "venmo"}
    await settle_order_sent(database, order, "venmo")
    frozen = await get_payment_purpose(database, order_id=order_id)
    assert frozen is not None
    assert len(frozen["sessions"]) > 0


async def test_freeze_twice_keeps_first(database: db.Db) -> None:
    order_id = await _camp_order(database)
    assert await freeze_payment_purpose(database, order_id=order_id) is True
    assert await freeze_payment_purpose(database, order_id=order_id) is False
    rows = await database.query("SELECT count(*) AS n FROM payment_purposes WHERE order_id = $1 AND payment_id IS NULL", [order_id])
    assert rows[0]["n"] == 1


async def test_two_freezes_at_once_make_one(database: db.Db) -> None:
    order_id = await _camp_order(database)
    answers = await asyncio.gather(*[freeze_payment_purpose(database, order_id=order_id) for _ in range(2)])
    assert sorted(answers) == [False, True]
    rows = await database.query("SELECT count(*) AS n FROM payment_purposes WHERE order_id = $1 AND payment_id IS NULL", [order_id])
    assert rows[0]["n"] == 1


async def test_freeze_booking_order_card_payment_not_empty(database: db.Db) -> None:
    teacher = await world.coach()
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    person = await world.player()
    [mine] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
    junior = await world.junior(person, "Noah Kim", 2016)
    await database.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [junior["id"]])
    group = await world.lesson(teacher, priceCents=5500, methods=["cash"], audience="all")
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    booking = await world.booked(person, session["id"], playerIds=[mine["id"], junior["id"]])
    order_id = booking["order"]["id"]
    await database.query(
        """INSERT INTO payments (id, provider_id, payer_user_id, purpose, order_id, amount_cents, mode, status, processor, idempotency_key)
           VALUES ('pay_bookord', $1, $2, 'booking', $3, 11360, 'checkout', 'pending', 'dev', 'pay_bookord')""",
        [teacher["providerId"], person["userId"], order_id],
    )
    assert await freeze_payment_purpose(database, payment_id="pay_bookord") is True
    frozen = await get_payment_purpose(database, payment_id="pay_bookord")
    assert frozen is not None
    assert len(frozen["sessions"]) == 2
    assert sorted(s["amountCents"] for s in frozen["sessions"]) == [5500, 5500]
