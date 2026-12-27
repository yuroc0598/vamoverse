from __future__ import annotations

from typing import TYPE_CHECKING, Any, Literal

from app.core import clock, text
from app.core.db import Db, maybe_one, tx
from app.core.isolate import for_each_isolated
from app.domains.bookings.repo import charges as repo
from app.domains.bookings.repo import records as booking_repo
from app.domains.bookings.service.booking_rule import rule_from
from app.domains.bookings.service.owed import reconcile_booking_claim
from app.domains.bookings.service.records import add_effects, get_booking, lock_booking, no_effects, notify_booker, notify_provider, when
from app.domains.bookings.service.terms import booking_card_cents, card_fee_text
from app.domains.packages.service.packages import return_credit
from app.domains.payments.service.core import cancel_open_checkouts, create_off_session_payment, request_refund
from app.domains.schedule.service.sessions import require_session
from app.domains.students.service.block_reviews import booking_settlement_held
from app.shared.format import format_money, kind_noun
from app.shared.names import first_name
from app.shared.time import format_date_time, format_time
from app.shared.wording import INVITE_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking, DayBeforeNames, PaymentStatus, SettleResult, SettleTerms
    from app.domains.payments.types import NewPayment, Payment
    from app.domains.schedule.types import SessionView
    from app.domains.settlement.types import Effects


async def _day_before_names(t: Db, booking: Booking, session: SessionView) -> DayBeforeNames:
    owner = await maybe_one(t, booking_repo.PLAYER_USER_BY_ID, [booking["playerId"]])
    self = not booking["playerId"] or (owner is not None and owner["userId"] == booking["bookedByUserId"])
    payer_row = await maybe_one(t, booking_repo.USER_NAME_BY_ID, [booking["bookedByUserId"]])
    payer = payer_row["name"] if payer_row else booking["playerName"]
    return {"self": self, "payer": payer, "date": format_date_time(session["startsAt"], session["timezone"], {"hour": None, "minute": None})}


async def charge_later(
    t: Db, booking: Booking, session: SessionView, purpose: Literal["booking", "late_cancel_fee", "no_show_fee"], amount_cents: int, effects: Effects
) -> PaymentStatus:
    new_payment: NewPayment = {
        "providerId": booking["providerId"],
        "payerUserId": booking["bookedByUserId"],
        "purpose": purpose,
        "amountCents": amount_cents,
        "bookingId": booking["id"],
    }
    fee_share = booking.get("feeShareCents")
    if purpose == "booking" and fee_share is not None and amount_cents == booking["priceCents"]:
        new_payment["processingFeeCents"] = fee_share
        new_payment["orderId"] = booking.get("orderId")
    outcome = await create_off_session_payment(t, new_payment)
    await t.query(repo.SET_BALANCE_DUE, [booking["id"], amount_cents])
    if "blocked" in outcome:
        await t.query(repo.SET_CHARGE_FAILED, [booking["id"]])
        if booking["cardTiming"] == "day_before" and purpose == "booking":
            names = await _day_before_names(t, booking, session)
            await notify_booker(
                t,
                dict(booking),
                "payment.card_needed",
                text.fill(INVITE_COPY["noCardTitle"], title=session["title"]),
                text.fill(
                    INVITE_COPY["noCardFamily"],
                    whose="your" if names["self"] else f"{first_name(booking['playerName'])}’s",
                    when=f"{names['date']} at {format_time(session['startsAt'], session['timezone'])}",
                    coach=first_name(session["providerName"]),
                ),
            )
            await notify_provider(
                t,
                session,
                "payment.card_needed",
                text.fill(INVITE_COPY["noCardCoach"], payer=names["payer"], kid=first_name(booking["playerName"]), date=names["date"]),
                session["title"],
            )
        else:
            await notify_booker(
                t,
                dict(booking),
                "payment.card_needed",
                f"Add a card for {session['title']}",
                f"{card_fee_text(amount_cents)} is due to {session['providerName']}. Add a card from your booking.",
            )
        return "failed"
    if outcome.get("deferred"):
        await notify_provider(
            t,
            session,
            "payouts.needed",
            "Finish payout setup to get paid",
            f"{format_money(amount_cents)} for {session['title']} will be charged once your payouts are active again.",
            f"payouts.needed:{booking['id']}:{purpose}",
        )
    else:
        effects["charges"].append(outcome["paymentId"])
    return "due"


async def refund_booking_up_to(t: Db, booking_id: str, cents: int, effects: Effects, with_fee: bool) -> None:
    if cents <= 0:
        return
    payments = await t.query(repo.REFUNDABLE, [booking_id])
    left = cents
    for p in payments:
        if left <= 0:
            break
        amount = min(left, p["refundable"])
        await request_refund(t, p["id"], amount, {"withFee": with_fee})
        effects["refunds"].append(p["id"])
        left -= amount


async def settle_end(
    t: Db, booking: Booking, session: SessionView, terms: SettleTerms, fee_purpose: Literal["late_cancel_fee", "no_show_fee"], by_coach: bool
) -> SettleResult:
    effects = no_effects()
    payment_status = booking["paymentStatus"]
    if terms["refundCents"] > 0:
        card = await booking_card_cents(t, booking["id"])
        await refund_booking_up_to(t, booking["id"], min(terms["refundCents"], card), effects, by_coach or terms["refundCents"] >= card)
        if booking["paymentStatus"] == "paid" and terms["refundCents"] >= booking["priceCents"]:
            payment_status = "refunded"
    purchase_id = booking.get("packagePurchaseId")
    if booking["paymentStatus"] == "credit" and purchase_id and terms["returnCredit"]:
        await return_credit(t, purchase_id)
        payment_status = "refunded"
    if booking["paymentStatus"] == "due" or booking["paymentStatus"] == "charging" or booking["paymentStatus"] == "failed":
        await cancel_pending_charges(t, booking["id"])
        if booking["paymentStatus"] == "failed":
            await t.query(repo.SET_BALANCE_DUE_ZERO, [booking["id"]])
        payment_status = "none"
        if terms["feeCents"] > 0:
            await t.query(repo.SET_BALANCE_DUE, [booking["id"], terms["feeCents"]])
            payment_status = "failed" if booking["paymentStatus"] == "failed" else "due"
    checkouts = await cancel_pending_checkouts(t, booking["id"])
    if checkouts:
        effects["checkouts"] = checkouts
    return {"effects": effects, "paymentStatus": payment_status}


async def cancel_pending_charges(t: Db, booking_id: str) -> None:
    await t.query(repo.CANCEL_PENDING_CHARGES, [booking_id])


async def cancel_pending_checkouts(t: Db, booking_id: str) -> list[str]:
    return await cancel_open_checkouts(t, {"bookingId": booking_id})


async def close_card_pages(t: Db, booking_id: str) -> list[str]:
    await lock_booking(t, booking_id)
    return await cancel_pending_checkouts(t, booking_id)


async def charge_day_before(db: Db, booking_ids: list[str] | None = None) -> Effects:
    effects = no_effects()
    due = await db.query(repo.DAY_BEFORE_DUE, [booking_ids, clock.business_now()])

    async def run(r: dict[str, Any]) -> None:
        async with tx() as t:
            add_effects(effects, await _queue_day_before(t, r["id"]))

    await for_each_isolated(due, "bookings.day_before_failed", lambda r: r["id"], run)
    return effects


async def _queue_day_before(t: Db, booking_id: str) -> Effects:
    locked = await lock_booking(t, booking_id)
    booking: Booking = locked["booking"]
    session: SessionView = locked["session"]
    effects = no_effects()
    if booking["status"] != "confirmed" or booking["paymentStatus"] != "due" or booking["cardTiming"] != "day_before":
        return effects
    now = clock.business_now()
    if (
        clock.ms(session["startsAt"]) - clock.ms(now) >= rule_from(booking, session)["cancelWindowHours"] * 3_600_000
        or clock.ms(session["endsAt"]) <= clock.ms(now)
        or session["status"] != "scheduled"
    ):
        return effects
    if await maybe_one(t, repo.QUEUE_OPEN, [booking["id"]]):
        return effects
    if await maybe_one(t, repo.QUEUE_SENT, [booking["id"]]):
        return effects
    if await booking_settlement_held(t, booking["id"]):
        return effects
    status = await charge_later(t, booking, session, "booking", booking["priceCents"], effects)
    await t.query(repo.QUEUE_SET_STATUS, [booking["id"], "charging" if status == "due" else status])
    return effects


async def on_charge_result(t: Db, payment: Payment, ok: bool, message: str | None) -> None:
    if not payment["bookingId"]:
        return
    booking = await get_booking(t, payment["bookingId"], for_update=True)
    if booking is None:
        return
    await t.query(repo.CHARGE_RESULT_UPDATE, [booking["id"], "paid" if ok else "failed"])
    await reconcile_booking_claim(t, booking["id"], by_card=True)
    if ok and booking["cardTiming"] == "day_before" and payment["purpose"] == "booking":
        session = await require_session(t, booking["sessionId"])
        names = await _day_before_names(t, booking, session)
        await notify_booker(
            t,
            dict(booking),
            "payment.charged",
            text.fill(INVITE_COPY["chargedTitle"], title=session["title"]),
            text.fill(
                INVITE_COPY["chargedNotice"],
                amount=format_money(payment["amountCents"] + payment["processingFeeCents"]),
                whose="your" if names["self"] else f"{first_name(booking['playerName'])}’s",
                date=names["date"],
            ),
            f"payment.charged:{payment['id']}",
        )
    if not ok and booking["cardTiming"] == "day_before":
        session = await require_session(t, booking["sessionId"])
        names = await _day_before_names(t, booking, session)
        await notify_booker(
            t,
            dict(booking),
            "payment.failed",
            text.fill(INVITE_COPY["declinedTitle"], title=session["title"]),
            text.fill(
                INVITE_COPY["declinedFamily"],
                whose="your" if names["self"] else f"{first_name(booking['playerName'])}’s",
                when=f"{names['date']} at {format_time(session['startsAt'], session['timezone'])}",
                coach=first_name(session["providerName"]),
            ),
            f"payment.failed:{payment['id']}",
        )
        await notify_provider(
            t,
            session,
            "payment.failed",
            text.fill(INVITE_COPY["declinedCoach"], payer=names["payer"], kid=first_name(booking["playerName"]), date=names["date"]),
            f"{session['title']} · {format_money(payment['amountCents'])}",
        )
    elif not ok:
        session = await require_session(t, booking["sessionId"])
        await notify_booker(
            t,
            dict(booking),
            "payment.failed",
            f"Payment didn’t go through: {session['title']}",
            text.fill(
                "{head} Update your card from your booking so {coach} gets paid.",
                head=message if message is not None else "Your card was declined.",
                coach=session["providerName"],
            ),
            f"payment.failed:{payment['id']}",
        )
        await notify_provider(
            t,
            session,
            "payment.failed",
            f"A card was declined for a {kind_noun(session['kind'])}",
            f"{format_money(payment['amountCents'])} for {when(session)}. We’ve asked the player to update their card.",
        )
