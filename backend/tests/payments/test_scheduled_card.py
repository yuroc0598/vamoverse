from __future__ import annotations

from typing import Any

from app.core import db
from app.domains.bookings.service import cancelling
from app.domains.bookings.service.queries import get_booking_detail
from app.domains.payments.service.ledger import money_ledger
from app.domains.payments.service.to_pay import to_pay_read
from app.domains.todo.service.todo_list import todo_list
from tests import world


async def _scheduled_lesson(database: db.Db) -> tuple[Any, Any, str]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alexr' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Chen")
    kid = await world.junior(parent, "Maya", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    lesson = await world.lesson(teacher, audience="all", capacity=8, title="Private lesson", priceCents=9000, methods=["venmo"], startDate=world.in_days(2))
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    made = await world.booked(parent, srow["id"], playerIds=[kid["id"]])
    booking_id = made["booking"]["id"]
    await db.db.query(
        "UPDATE bookings SET payment_status = 'due', pay_method = 'card', card_timing = 'day_before', cancel_window_hours = 24 WHERE id = $1",
        [booking_id],
    )
    await db.db.query("INSERT INTO payment_methods (id, user_id, processor) VALUES ('pm_sched', $1, 'dev')", [parent["userId"]])
    return teacher, parent, booking_id


async def test_scheduled_card_row_on_both_ledgers_without_actions(database: db.Db) -> None:
    teacher, parent, booking_id = await _scheduled_lesson(database)
    coach = await money_ledger(db.db, teacher)
    assert len(coach["pending"]) == 1
    [row] = coach["pending"]
    assert (row["amountCents"], row["method"]) == (9000, "card")
    assert row["actions"] == []
    assert row["chargeAt"] is not None and (row["priceCents"], row["feeCents"]) == (9000, 300)
    family = await money_ledger(db.db, parent)
    assert len(family["pending"]) == 1
    [frow] = family["pending"]
    assert (frow["amountCents"], frow["method"]) == (-9300, None)
    assert frow["label"].startswith("Card · $93 total ($90 + $3 fee) · ") and "(includes" not in frow["label"]
    assert frow["actions"] == []
    assert frow["chargeAt"] is not None
    pay = await to_pay_read(db.db, parent["userId"])
    assert pay["toPay"] is not None
    assert (pay["toPay"]["totalCents"], pay["toPay"]["count"], pay["toPay"]["scheduledCents"]) == (0, 0, 9300)
    [item] = pay["toPay"]["items"]
    assert (item["amountCents"], item["scheduled"], item["method"]) == (9300, True, "card")
    assert item["chargeAt"] is not None and item["dueText"] is not None and "$93" in item["dueText"]
    detail = await get_booking_detail(db.db, parent, booking_id)
    assert detail["canPayBalance"] is False and detail["payByCard"] is None
    assert detail["orderStatus"] is not None and detail["orderStatus"]["chargeAt"] is not None


async def test_scheduled_card_cancel_leaves_no_row_and_no_refund(database: db.Db) -> None:
    teacher, parent, booking_id = await _scheduled_lesson(database)
    await cancelling.cancel_booking(db.db, booking_id, by_provider=False, quiet=True)
    coach = await money_ledger(db.db, teacher)
    family = await money_ledger(db.db, parent)
    assert coach["pending"] == [] and family["pending"] == []
    assert coach["completed"] == [] and family["completed"] == []
    pay = await to_pay_read(db.db, parent["userId"])
    assert pay["toPay"] is None


async def test_planned_charge_on_live_and_cancelled_reads(database: db.Db) -> None:
    teacher, parent, booking_id = await _scheduled_lesson(database)
    detail = await get_booking_detail(db.db, parent, booking_id)
    assert detail["plannedCharge"] is not None
    assert (detail["plannedCharge"]["amountCents"], detail["plannedCharge"]["processingFeeCents"], detail["plannedCharge"]["totalCents"]) == (9000, 300, 9300)
    assert detail["plannedCharge"]["chargeAt"] is not None
    [srow] = await db.db.query("SELECT starts_at FROM sessions s JOIN bookings b ON b.session_id = s.id WHERE b.id = $1", [booking_id])
    await db.db.query(
        """INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, processing_fee_cents, mode, status, processor,
           idempotency_key, charge_at, attempts) VALUES ($1, $2, $3, 'booking', $4, 9000, 300, 'off_session', 'pending', 'dev', $1, $5, 0)""",
        ["pay_void1", teacher["providerId"], parent["userId"], booking_id, srow["starts_at"]],
    )
    await cancelling.cancel_booking(db.db, booking_id, by_provider=False, quiet=True)
    cancelled = await get_booking_detail(db.db, parent, booking_id)
    assert cancelled["plannedCharge"] is not None
    assert (cancelled["plannedCharge"]["totalCents"], cancelled["plannedCharge"]["chargeAt"]) == (9300, srow["starts_at"])
    coach_detail = await get_booking_detail(db.db, teacher, booking_id)
    assert coach_detail["plannedCharge"] is None


async def test_scheduled_charge_absent_from_todo_until_failed(database: db.Db) -> None:
    _, parent, booking_id = await _scheduled_lesson(database)
    todos = await todo_list(db.db, parent)
    assert f"pay:{booking_id}" not in [c["id"] for c in todos["cards"]]
    await db.db.query("UPDATE bookings SET payment_status = 'failed' WHERE id = $1", [booking_id])
    todos = await todo_list(db.db, parent)
    [card] = [c for c in todos["cards"] if c["id"] == f"pay:{booking_id}"]
    assert "Card didn’t go through" in (card.get("detail") or "")
