from __future__ import annotations

from typing import Any

from app.core import db
from app.domains.bookings.coach_schemas import MarkPaid
from app.domains.bookings.schemas import Cancellation
from app.domains.bookings.service import queries as booking_queries_svc
from app.domains.bookings.service.cancel_request import cancel as cancel_request
from app.domains.bookings.service.cancel_words import cancelled_refund_body
from app.domains.bookings.service.coach import mark_booking_paid
from tests import world


def _back(**over: object) -> dict[str, object]:
    base: dict[str, object] = {
        "backPrice": 0,
        "backFee": 0,
        "paidPrice": 0,
        "paidFee": 0,
        "directPaid": 0,
        "directBack": 0,
        "directMethod": None,
        "prepaidLeft": None,
    }
    base.update(over)
    return base


def test_full_card_refund_words() -> None:
    assert (
        cancelled_refund_body(late=False, coach_name="Alex Rivera", back=_back(paidPrice=9000, paidFee=300, backPrice=9000, backFee=300))
        == "$93 went back to your card ($90 + $3 card fee)."
    )


def test_late_card_refund_words() -> None:
    assert (
        cancelled_refund_body(late=True, coach_name="Alex Rivera", back=_back(paidPrice=9000, paidFee=300, backPrice=4500))
        == "Late fee $45. $45 went back to your card. The $3 card fee isn’t given back."
    )


def test_direct_refund_words() -> None:
    assert (
        cancelled_refund_body(late=False, coach_name="Alex Rivera", back=_back(directPaid=9000, directBack=9000, directMethod="venmo"))
        == "Alex sends $90 back by Venmo."
    )


def test_late_direct_refund_words() -> None:
    assert (
        cancelled_refund_body(late=True, coach_name="Alex Rivera", back=_back(directPaid=9000, directBack=4500, directMethod="venmo"))
        == "Late fee $45. Alex sends $45 back by Venmo."
    )


def test_nothing_back_words() -> None:
    assert cancelled_refund_body(late=True, coach_name="Alex Rivera", back=_back(paidPrice=9000)) == "Late fee $90. Nothing comes back."


def test_prepaid_back_words() -> None:
    assert (
        cancelled_refund_body(late=False, coach_name="Alex Rivera", back=_back(prepaidLeft=19), prepaid=True, prepaid_back=True)
        == "1 prepaid lesson is back · 19 left."
    )


def test_prepaid_used_words() -> None:
    assert cancelled_refund_body(late=True, coach_name="Alex Rivera", back=_back(), prepaid=True) == "The prepaid lesson was used."


def test_nothing_paid_has_no_body() -> None:
    assert cancelled_refund_body(late=False, coach_name="Alex Rivera", back=_back()) is None


async def _coach(name: str = "Alex Rivera") -> Any:
    teacher = await world.coach(name)
    stripe = "acct_test_w1_" + "".join(ch for ch in name.lower().replace(" ", "") if ch.isalnum())
    await db.db.query(
        "UPDATE providers SET stripe_account_id = $2, charges_enabled = true, venmo_handle = 'coach', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"], stripe],
    )
    return teacher


async def test_cancelled_venmo_booking_headline(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, capacity=8, priceCents=9000, methods=["venmo"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    payer = await world.player("Venmo Vera")
    made = await world.booked(payer, session["id"], method="venmo")
    booking_id = made["booking"]["id"]
    await mark_booking_paid(db.db, teacher["providerId"], booking_id, MarkPaid(method="venmo"))
    await cancel_request(db.db, teacher, booking_id, Cancellation(), None)
    detail = await booking_queries_svc.get_booking_detail(db.db, payer, booking_id)
    assert detail["headline"] == {"tone": "bad", "title": "Cancelled", "body": "Alex sends $90 back by Venmo."}


async def test_cancelled_card_booking_headline(database: db.Db) -> None:
    teacher = await _coach("Card Carl")
    group = await world.lesson(teacher, capacity=8, priceCents=9000, methods=["card"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    payer = await world.player("Card Cora")
    made = await world.booked(payer, session["id"], method="card")
    booking_id = made["booking"]["id"]
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, processing_fee_cents,"
        " refund_requested_cents, fee_refund_requested_cents, mode, status, processor, idempotency_key)"
        " VALUES ($1, $2, $3, 'booking', $4, 9000, 300, 9000, 300, 'checkout', 'refunded', 'dev', $5)",
        [f"pay_hl_{booking_id[-8:]}", teacher["providerId"], payer["userId"], booking_id, f"hl_{booking_id[-8:]}"],
    )
    await db.db.query("UPDATE bookings SET status = 'cancelled', payment_status = 'refunded' WHERE id = $1", [booking_id])
    detail = await booking_queries_svc.get_booking_detail(db.db, payer, booking_id)
    assert detail["headline"] == {"tone": "bad", "title": "Cancelled", "body": "$93 went back to your card ($90 + $3 card fee)."}


async def test_cancelled_signup_headline(database: db.Db) -> None:
    from app.domains.events.service.registration_detail import _cancel_refund_body

    look: dict[str, Any] = {
        "back": {"back": 9000, "fee_back": 300},
        "paid": {"n": 9300, "fee": 300},
        "refunds_hl": {"refundDirect": None, "refundSent": None},
    }
    event: dict[str, Any] = {"creatorName": "Olivia Organizer"}
    reg: dict[str, Any] = {"status": "cancelled", "sentCents": None, "paidExternalCents": 0, "paymentStatus": "refunded", "priceCents": 9000}
    assert _cancel_refund_body(event, reg, look) == "$93 went back to your card ($90 + $3 card fee)."
