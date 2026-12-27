from __future__ import annotations

from app.core import db
from app.core.db import tx
from app.core.errors import AppError
from app.domains.bookings.service import request_cards as cards_svc
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.bookings.service.paid import on_booking_paid
from app.domains.bookings.service.request_offers import take_offer_with_checkout
from app.domains.schedule.service.sessions import require_session
from tests import world


async def _coach(name: str = "Alex Rivera") -> dict:
    teacher = await world.coach(name)
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_test_w1_lt', charges_enabled = true,"
        " venmo_handle = 'coach', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _offered(teacher: dict, waiter_name: str = "Wait Wendy", kind: str = "group", **kw: object) -> tuple[dict, dict, str]:
    group = await world.lesson(teacher, kind=kind, capacity=1, priceCents=4000, methods=["card", "venmo", "zelle", "cash"], **kw)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    seat = await world.booked(await world.player("Seat Sam"), session["id"], method="venmo")
    waiter = await world.player(waiter_name)
    made = await world.booked(waiter, session["id"], method="venmo")
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [seat["booking"]["id"]])
        await promote_waitlist(t, await require_session(t, session["id"]))
    place = await cards_svc.read_wait_place(db.db, made["booking"]["id"], "family")
    assert place["state"] == "offered"
    return waiter, made["booking"], place["version"]


async def test_pick_keeps_the_offer_open(database: db.Db) -> None:
    teacher = await _coach()
    waiter, booking, version = await _offered(teacher)
    out = await take_offer_with_checkout(db.db, waiter, booking["id"], version, "venmo", False)
    assert out["next"] == "mark_sent"
    assert out["booking"]["status"] == "offered"
    assert out["booking"]["offerExpiresAt"] is not None
    assert out["booking"]["payMethod"] == "venmo"


async def test_sent_books_and_reports_together(database: db.Db) -> None:
    teacher = await _coach()
    waiter, booking, version = await _offered(teacher, "Sent Sue")
    out = await take_offer_with_checkout(db.db, waiter, booking["id"], version, "venmo", True)
    assert out["next"] == "confirmed"
    assert out["booking"]["status"] == "confirmed"
    [row] = await db.db.query('SELECT sent_method AS "m", sent_at AS "at" FROM bookings WHERE id = $1', [booking["id"]])
    assert (row["m"], row["at"] is not None) == ("venmo", True)


async def test_sent_after_expiry_books_nothing(database: db.Db) -> None:
    teacher = await _coach()
    waiter, booking, version = await _offered(teacher, "Late Lou")
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [booking["id"]])
    try:
        await take_offer_with_checkout(db.db, waiter, booking["id"], version, "venmo", True)
    except AppError as error:
        assert error.details.get("reason") == "offer_expired"
    else:
        raise AssertionError("expected offer_expired")
    [row] = await db.db.query('SELECT status, sent_at AS "at" FROM bookings WHERE id = $1', [booking["id"]])
    assert (row["status"], row["at"]) == ("expired", None)


async def test_cash_books_at_the_pick(database: db.Db) -> None:
    teacher = await _coach()
    waiter, booking, version = await _offered(teacher, "Cash Cal")
    out = await take_offer_with_checkout(db.db, waiter, booking["id"], version, "cash")
    assert (out["next"], out["booking"]["status"]) == ("confirmed", "confirmed")


async def test_card_stays_open_until_paid(database: db.Db) -> None:
    teacher = await _coach()
    waiter, booking, version = await _offered(teacher, "Card Cat")
    out = await take_offer_with_checkout(db.db, waiter, booking["id"], version, "card")
    assert out["next"] == "checkout"
    assert out["booking"]["status"] == "offered"
    assert out["booking"]["offerExpiresAt"] is not None


async def test_prepaid_take_books_at_once(database: db.Db) -> None:
    teacher = await _coach("Prepaid Pat")
    waiter, booking, version = await _offered(teacher, "Prepaid Pam", kind="private", accepts_credits=True)
    await db.db.query(
        "INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes) VALUES ($1, $2, 'Ten', 10, 80000, '{private}', 60)",
        [f"pkg_{booking['id'][-8:]}", teacher["providerId"]],
    )
    await db.db.query(
        "INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, duration_minutes, credits_total, credits_used, status)"
        " VALUES ($1, $2, $3, $4, '{private}', 60, 10, 0, 'active')",
        [f"pkp_{booking['id'][-8:]}", f"pkg_{booking['id'][-8:]}", teacher["providerId"], waiter["userId"]],
    )
    out = await take_offer_with_checkout(db.db, waiter, booking["id"], version, None, False, True)
    assert (out["next"], out["booking"]["status"], out["booking"]["paymentStatus"]) == ("confirmed", "confirmed", "credit")


async def test_paid_settle_on_a_dead_offer_refunds(database: db.Db) -> None:
    teacher = await _coach("Settle Sal")
    waiter, booking, _version = await _offered(teacher, "Settle Sue")
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [booking["id"]])
    pay_id = f"pay_{booking['id'][-8:]}"
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key)"
        " VALUES ($1, $2, $3, 'booking', $4, 4000, 'checkout', 'succeeded', 'dev', $5)",
        [pay_id, teacher["providerId"], waiter["userId"], booking["id"], f"key_{pay_id}"],
    )
    async with tx() as t:
        effects = await on_booking_paid(t, {"id": pay_id, "bookingId": booking["id"], "amountCents": 4000, "payerUserId": waiter["userId"]}, "paid")
    assert pay_id in effects["refunds"]
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking["id"]])
    assert row["status"] != "confirmed"
