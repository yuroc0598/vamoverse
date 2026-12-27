from datetime import timedelta

import httpx

from app.core import clock, db
from app.domains.bookings.service.settling import charge_day_before
from app.domains.payments.service.to_pay import family_to_pay
from tests import world
from tests.api.people import on_the_phone


async def test_removed_card_keeps_booking_payable(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Need Pay")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test', cancel_window_hours = 24 WHERE id = $1",
        [teacher["providerId"]],
    )
    payer = await world.player("Need Pam")
    await db.db.query("INSERT INTO payment_methods (id, user_id, processor, is_default) VALUES ('pm_gone', $1, 'dev', true)", [payer["userId"]])
    group = await world.lesson(teacher, priceCents=9300, methods=["card"], cardTiming="day_before", capacity=8)
    [session] = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    made = await world.booked(payer, session["id"], method="card")
    booking_id = made["booking"]["id"]
    await db.db.query("UPDATE payment_methods SET is_default = false WHERE id = 'pm_gone'")
    clock.pin(session["starts_at"] - timedelta(hours=24) + timedelta(minutes=1))
    try:
        await charge_day_before(db.db, [booking_id])
    finally:
        clock.pin(None)
    [booking] = await db.db.query("SELECT status, payment_status, balance_due_cents, charge_failed_at FROM bookings WHERE id = $1", [booking_id])
    assert (booking["status"], booking["payment_status"]) == ("confirmed", "failed")
    assert booking["balance_due_cents"] == 9300
    assert booking["charge_failed_at"] is not None
    assert await db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booking_id]) == []
    mine = await on_the_phone(payer)
    to_pay = await family_to_pay(db.db, payer["userId"])
    assert to_pay is not None
    [row] = [r for r in to_pay["items"] if r["bookingId"] == booking_id]
    assert row["amountCents"] == 9609
    coach = await on_the_phone(teacher)
    ledger = (await api.get("/v1/money/ledger", headers=coach)).json()
    [crow] = [r for r in ledger["pending"] if r["ref"] == booking_id]
    assert crow["label"] == "Waiting for payment"
    mine_ledger = (await api.get("/v1/money/ledger", headers=mine)).json()
    [frow] = [r for r in mine_ledger["pending"] if r["ref"] == booking_id]
    assert frow["cardFailed"] is True
    [retry] = [a for a in frow.get("actions") or [] if a["key"] == "tryAgain"]
    assert retry["command"] == "bookings.payBalance"
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()
    assert detail["canPayBalance"] is True
    assert detail["payByCard"] is not None


async def test_saved_card_stays_scheduled(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Sched Sam")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test', cancel_window_hours = 24 WHERE id = $1",
        [teacher["providerId"]],
    )
    payer = await world.player("Sched Sue")
    await db.db.query("INSERT INTO payment_methods (id, user_id, processor, is_default) VALUES ('pm_kept', $1, 'dev', true)", [payer["userId"]])
    group = await world.lesson(teacher, priceCents=9300, methods=["card"], cardTiming="day_before", capacity=8)
    [session] = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    made = await world.booked(payer, session["id"], method="card")
    to_pay = await family_to_pay(db.db, payer["userId"])
    assert to_pay is not None
    [planned] = [r for r in to_pay["items"] if r["bookingId"] == made["booking"]["id"]]
    assert planned["dueText"] is not None and planned["dueText"].startswith("Card ·")
