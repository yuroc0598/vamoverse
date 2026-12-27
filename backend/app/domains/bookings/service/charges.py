from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from app.core import text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.bookings.repo import charges as repo
from app.domains.bookings.service.owed import reconcile_booking_claim
from app.domains.bookings.service.records import BALANCE_STATUSES, get_booking, lock_booking, lock_own_booking, no_effects, notify_booker, notify_provider, when
from app.domains.bookings.service.settling import cancel_pending_checkouts
from app.domains.payments.service.core import request_refund
from app.domains.payments.service.paid_fix import outside_methods
from app.domains.payments.service.receipts import cancel_open_payments, change_receipt_method, fix_check, reverse_all_receipts, undo_check
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.wording import BOOKING_COPY, MARK_PAID_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking, ChangeBookingMethod
    from app.domains.payments.types import Payment
    from app.domains.schedule.types import SessionView
    from app.domains.settlement.types import Effects


async def waive_fee(t: Db, provider_id: str, booking_id: str) -> Booking:
    booking = await lock_own_booking(t, provider_id, booking_id)
    if booking["status"] not in BALANCE_STATUSES:
        raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
    await t.query(repo.WAIVE_PAYMENTS, [booking_id])
    if booking["paymentStatus"] == "due" or booking["paymentStatus"] == "failed":
        await t.query(repo.WAIVE_BOOKING, [booking_id])
    updated = await get_booking(t, booking_id)
    assert updated is not None
    return updated


async def unmark_paid_externally(t: Db, provider_id: str, booking_id: str) -> Booking:
    locked = await lock_booking(t, booking_id, provider_id)
    booking: Booking = locked["booking"]
    row = await maybe_one(t, repo.UNMARK_SELECT, [booking_id])
    assert row is not None
    if row["undo"] and row["undo"].get("part") and row["sentAt"]:
        raise fail.conflict(MARK_PAID_COPY["blocked"], {"reason": "undo_blocked"})
    undo = await undo_check(
        t,
        "booking_id",
        {
            "id": booking_id,
            "status": booking["status"],
            "paymentStatus": booking["paymentStatus"],
            "paidExternalAt": row["paidExternalAt"],
            "undo": row["undo"],
        },
    )
    await t.query(
        repo.UNMARK_RESTORE,
        [
            booking_id,
            undo["paymentStatus"],
            undo["payMethod"],
            undo["sentMethod"],
            undo["sentAt"],
            undo["sentCents"],
            undo["sentBackCents"],
            undo["notReceivedAt"],
            undo["balanceDueCents"],
            undo.get("cardTiming"),
        ],
    )
    updated = await get_booking(t, booking_id)
    assert updated is not None
    return updated


async def change_paid_method(t: Db, provider_id: str, booking_id: str, method: Literal["venmo", "zelle", "cash"]) -> Booking:
    locked = await lock_booking(t, booking_id, provider_id)
    booking: Booking = locked["booking"]
    session: SessionView = locked["session"]
    await fix_check(t, "booking_id", booking_id, booking["paymentStatus"])
    if method not in outside_methods(session["methods"]):
        raise fail.bad_request("That way to pay isn’t offered here.", {"reason": "method_not_accepted"})
    await change_receipt_method(t, "booking_id", booking_id, method)
    await t.query(repo.CHANGE_METHOD_UPDATE, [booking_id, method])
    updated = await get_booking(t, booking_id)
    assert updated is not None
    return updated


async def mark_not_paid(t: Db, provider_id: str, booking_id: str) -> Booking:
    locked = await lock_booking(t, booking_id, provider_id)
    booking: Booking = locked["booking"]
    await fix_check(t, "booking_id", booking_id, booking["paymentStatus"])
    await reverse_all_receipts(t, "booking_id", booking_id)
    await t.query(repo.NOT_PAID_UPDATE, [booking_id])
    updated = await get_booking(t, booking_id)
    assert updated is not None
    return updated


async def on_balance_paid(t: Db, payment: Payment, booking: Booking, session: SessionView) -> Effects:
    effects = no_effects()
    if booking["paymentStatus"] != "due" and booking["paymentStatus"] != "failed":
        await request_refund(t, payment["id"], payment["amountCents"], {"withFee": True})
        effects["refunds"].append(payment["id"])
        await notify_booker(
            t,
            dict(booking),
            "booking.refunded",
            f"Refunded: {session['title']}",
            "This was already paid, so we refunded your payment in full.",
            f"balance.refunded:{payment['id']}",
        )
        return effects
    owed_row = await maybe_one(t, repo.BALANCE_OWED, [booking["id"]])
    assert owed_row is not None
    owed_now = owed_row["cents"]
    if payment["amountCents"] != owed_now:
        await request_refund(t, payment["id"], payment["amountCents"], {"withFee": True})
        effects["refunds"].append(payment["id"])
        await notify_booker(
            t,
            dict(booking),
            "booking.refunded",
            f"Refunded: {session['title']}",
            text.fill(BOOKING_COPY["amountChangedRefund"], amount=format_money(owed_now)),
            f"balance.refunded:{payment['id']}",
        )
        return effects
    await t.query(repo.BALANCE_CANCEL_OTHERS, [booking["id"], payment["id"]])
    await t.query(repo.BALANCE_PAID, [booking["id"]])
    await reconcile_booking_claim(t, booking["id"], by_card=True)
    await notify_provider(
        t,
        session,
        "payment.received",
        f"{booking['playerName']} paid {format_money(payment['amountCents'])}",
        f"{session['title']}, {when(session)}.",
        f"payment.received:{payment['id']}",
    )
    return effects


async def change_booking_method(t: Db, booking_id: str, method: Literal["venmo", "zelle", "cash"]) -> ChangeBookingMethod:
    locked = await lock_booking(t, booking_id)
    booking: Booking = locked["booking"]
    session: SessionView = locked["session"]
    if booking["status"] not in ("confirmed", "attended", "no_show", "late_cancelled") or booking["paymentStatus"] not in ("due", "failed"):
        raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
    if method not in session["methods"]:
        raise fail.bad_request(f"{first_name(session['providerName'])} doesn’t take that way to pay.", {"reason": "method_not_offered"})
    pages = await cancel_pending_checkouts(t, booking_id)
    await cancel_open_payments(t, "booking_id", booking_id)
    await t.query(repo.CHANGE_BOOKING_UPDATE, [booking_id, method])
    return {"booking": await get_booking(t, booking_id), "pages": pages}
