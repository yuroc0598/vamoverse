from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.return_url import return_url
from app.core.text import fill
from app.domains.bookings.repo import checkout as repo
from app.domains.bookings.repo import queries as queries_repo
from app.domains.bookings.service import checkout_quote as checkout_quote_svc
from app.domains.bookings.service import links, records
from app.domains.bookings.service import orders as orders_svc
from app.domains.bookings.service import owed as owed_svc
from app.domains.bookings.service.access import require_player_side
from app.domains.bookings.service.booking_rule import rule_from
from app.domains.bookings.service.payment_scope import is_per_lesson
from app.domains.bookings.service.pending_checkout import saves_card
from app.domains.bookings.service.records import pct
from app.domains.bookings.service.repeat_card import repeat_card_bookings, repeat_card_checkout
from app.domains.bookings.service.terms import booking_card
from app.domains.payments.service import core as pay_core
from app.domains.payments.service import direct as pay_direct
from app.domains.payments.service import orders as pay_orders
from app.domains.payments.service.quote_core import build_money_quote
from app.domains.schedule.service import sessions as sched_sessions
from app.shared import fees, format, time
from app.shared.format_money import format_money
from app.shared.wording import CLAIMS_COPY, INVITE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import Booking, CheckoutLink
    from app.domains.payments.types import NewPayment, PaymentPurpose
    from app.domains.schedule.types import SessionView
    from app.shared.fees import FeeBooking

MIN_CHECKOUT_MS = 31 * 60_000
MAX_CHECKOUT_MS = 23 * 3_600_000


async def booking_checkout_url(db: Db, booking_id: str) -> str:
    async with tx() as t:
        booking = await records.require_booking(t, booking_id)
        await records.lock_session(t, booking["sessionId"])
        await t.query(repo.LOCK_BOOKING, [booking_id])
        booking = await records.require_booking(t, booking_id)
        if booking.get("status") not in ("held", "offered", "invited") or booking.get("paymentStatus") != "due":
            raise fail.conflict("This booking is already confirmed." if booking.get("status") == "confirmed" else "This booking can no longer be paid.")
        session = await sched_sessions.require_session(t, booking["sessionId"])
        records.assert_not_started(session)
        repeat = (
            await repeat_card_checkout(t, booking["id"])
            if is_per_lesson(session) and booking.get("status") == "held" and booking.get("cardTiming") == "day_before"
            else None
        )
        if repeat and repeat.get("bookingId") != booking.get("id"):
            repeat_booking = await records.require_booking(t, repeat["bookingId"])
            await records.lock_session(t, repeat_booking["sessionId"])
            await t.query(repo.LOCK_BOOKING, [repeat["bookingId"]])
            booking = await records.require_booking(t, repeat["bookingId"])
            session = await sched_sessions.require_session(t, booking["sessionId"])
        found = None if repeat else await maybe_one(t, repo.PENDING_CHECKOUT, [booking["id"]])
        pending = repeat or found
        setup = bool(repeat) or saves_card([found] if found else [], booking)
        if not pending:
            fee_share = booking.get("feeShareCents")

            async def _create(t: Db) -> str:
                payment: NewPayment = {
                    "providerId": booking["providerId"],
                    "payerUserId": booking["bookedByUserId"],
                    "bookingId": booking["id"],
                    "purpose": "card_setup" if setup else "booking",
                    "amountCents": 0 if setup else booking["priceCents"],
                }
                if not setup and fee_share is not None:
                    payment["processingFeeCents"] = fee_share
                return await pay_core.create_checkout_payment(t, payment)

            pending = {"id": await _create(t)}
    hold_ms = clock.ms(booking.get("holdExpiresAt") or booking.get("offerExpiresAt") or clock.now())
    now_ms = clock.ms(clock.now())
    expires_ms = min(now_ms + MAX_CHECKOUT_MS, max(now_ms + MIN_CHECKOUT_MS, hold_ms))
    original = await checkout_quote_svc.build_checkout_quote_inputs(db, pending["id"])
    return await pay_core.open_checkout(
        db,
        pending["id"],
        description=await card_setup_text(db, booking, session, bool(repeat))
        if setup
        else f"{session.get('title')} · {time.format_date_time(session.get('startsAt'), session.get('timezone', ''))}",
        success_url=return_url(
            f"{links.booking_path(booking['id'])}&{'saved' if setup else 'paid'}=1",
            "card_saved" if setup else "paid",
        ),
        cancel_url=return_url(f"/s/{session.get('id')}", "cancelled"),
        expires_at=clock.from_ms(expires_ms),
        quote=build_money_quote(original) if original else None,
    )


async def balance_checkout_url(db: Db, booking_id: str) -> str:
    async with tx() as t:
        booking = await records.require_booking(t, booking_id)
        order_id = booking.get("orderId")
        if order_id:
            await orders_svc.lock_booking_order(t, order_id)
        else:
            await records.lock_session(t, booking["sessionId"])
            await t.query(repo.LOCK_BOOKING, [booking_id])
        owed = await owed_svc.get_owed(t, booking_id)
        if not owed:
            raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
        if not owed.get("canPayByCard"):
            raise fail.conflict(
                f"{owed.get('providerName')} doesn’t take cards. Pay them another way.",
                {"reason": "coach_cannot_take_cards"},
            )

        def waiting() -> Exception:
            first = (text.split_words(text.trim(owed.get("providerName", ""))) or [owed.get("providerName", "")])[0]
            return fail.conflict(text.fill_all(CLAIMS_COPY["waitingConfirm"], coach=first), {"reason": "claim_pending"})

        if pay_direct.sent_claim_of(owed):
            raise waiting()
        if order_id and not await pay_orders.order_is_pay_later(t, order_id) and await pay_orders.order_has_open_claim(t, "bookings", order_id):
            raise waiting()
        status = owed.get("status")
        purpose: PaymentPurpose = "late_cancel_fee" if status == "late_cancelled" else "no_show_fee" if status == "no_show" else "booking"
        amount = owed.get("amountCents", 0)
        pending = await maybe_one(t, repo.PENDING_BALANCE, [booking_id, purpose, amount])
        if not pending:
            fee_params: FeeBooking | None = (
                {"priceCents": booking["priceCents"], "feeShareCents": booking.get("feeShareCents")} if purpose == "booking" else None
            )
            new_payment: NewPayment = {
                "providerId": owed.get("providerId"),
                "payerUserId": owed.get("bookedByUserId"),
                "bookingId": booking_id,
                "purpose": purpose,
                "amountCents": amount,
                "processingFeeCents": fees.card_fee_now(amount, fee_params),
            }
            new_id = await pay_core.create_checkout_payment(t, new_payment)
            pending = {"id": new_id}
        pending_id = pending["id"]
        owed_out = owed
    original = await checkout_quote_svc.build_checkout_quote_inputs(db, pending_id)
    return await pay_core.open_checkout(
        db,
        pending_id,
        description=f"{owed_out.get('sessionTitle')} · {time.format_date_time(owed_out.get('startsAt'), owed_out.get('timezone', ''))}",
        success_url=return_url(f"{links.booking_path(booking_id)}&paid=1", "paid"),
        cancel_url=return_url(links.booking_path(booking_id), "cancelled"),
        expires_at=clock.from_ms(clock.ms(clock.now()) + MAX_CHECKOUT_MS),
        quote=build_money_quote(original) if original else None,
    )


async def _day_before_sentence(db: Db, booking: Booking, session: SessionView, charge_at: datetime) -> str:
    rule = rule_from(booking, session)
    window = int(rule["cancelWindowHours"])
    fee_pct = rule["lateCancelFeePct"]
    hours = f"{window} hour{'s' if window != 1 else ''} before"
    date = time.format_date_time(charge_at, session.get("timezone", ""))
    late_fee = pct(booking.get("priceCents", 0), fee_pct)
    share = ", the full price" if fee_pct == 100 else ", half the price" if fee_pct == 50 else ""
    card = await booking_card(db, booking["id"])
    fee = card["cardFeeCents"] or booking.get("feeShareCents") or fees.processing_fee_cents(booking.get("priceCents", 0))
    kept = f" The {format_money(fee)} card fee isn\u2019t given back." if fee > 0 else ""
    return (
        f"Free to cancel until {hours}. Your card is charged {date}, when free cancelling ends. "
        f"If you cancel later, the late fee is {format_money(late_fee)}{share}.{kept}"
    )


async def card_setup_text(db: Db, booking: Booking, session: SessionView, repeat: bool = False) -> str:
    if booking.get("paymentStatus") == "credit":
        return "To pay 1 prepaid lesson"
    fee_share = booking.get("feeShareCents")
    amount = format.card_with_fee(
        booking.get("priceCents", 0),
        fee_share if fee_share is not None else fees.processing_fee_cents(booking.get("priceCents", 0)),
    )
    if booking.get("cardTiming") != "day_before":
        return fill(INVITE_COPY["saveCardAfter"], amount=amount)
    window_ms = rule_from(booking, session)["cancelWindowHours"] * 3_600_000
    now_ms = clock.ms(clock.now())

    def charge_on(at: datetime) -> datetime:
        return clock.from_ms(max(now_ms, clock.ms(at) - window_ms))

    repeat_rows = (
        [b for b in await repeat_card_bookings(db, booking["id"]) if b.get("status") == "held" and clock.ms(b["startsAt"]) > now_ms] if repeat else None
    )

    def is_due_now(at: datetime) -> bool:
        return clock.ms(at) - window_ms <= now_ms

    if repeat_rows is not None and any(b.get("priceCents") != booking.get("priceCents") or is_due_now(b["startsAt"]) for b in repeat_rows):
        charges = []
        for b in repeat_rows:
            when = (
                "after saving your card"
                if is_due_now(b["startsAt"])
                else f"on {time.format_date_time(charge_on(b['startsAt']), session.get('timezone', ''), {'hour': None, 'minute': None})}"
            )
            charges.append(f"{format.card_with_fee(b.get('priceCents', 0), fees.processing_fee_cents(b.get('priceCents', 0)))} {when}")
        return f"Save your card. Each lesson is charged separately: {'; '.join(charges)}."
    if repeat_rows is not None:
        dates = repeat_rows
    else:
        dates = await db.query(repo.REPEAT_HELD, [booking.get("offeringId"), booking.get("playerId"), clock.business_now()])
    charge_dates: list[datetime | str] = [charge_on(d["startsAt"]) for d in (dates or [{"startsAt": session.get("startsAt")}])]
    if (
        len(charge_dates) == 1
        and isinstance(charge_dates[0], datetime)
        and clock.ms(charge_dates[0]) > now_ms
        and rule_from(booking, session)["lateCancelFeePct"] > 0
    ):
        return await _day_before_sentence(db, booking, session, charge_dates[0])
    if len(charge_dates) == 1:
        return fill(
            INVITE_COPY["saveCardOne"],
            amount=amount,
            date=time.format_date_time(charge_dates[0], session.get("timezone", ""), {"hour": None, "minute": None}),
        )
    return fill(
        INVITE_COPY["saveCardText"],
        amount=amount,
        window=format.window_text(rule_from(booking, session)["cancelWindowHours"]),
        dates=time.dates_list(charge_dates, session.get("timezone", "")),
    )


async def open_checkout(db: Db, actor: Actor, booking_id: str, link: str | None) -> CheckoutLink:
    booking = await require_player_side(db, actor, booking_id, link, "pay")
    if booking.get("status") == "invited":
        raise fail.conflict("Confirm the invite first.")
    order_id = (await records.require_booking(db, booking_id)).get("orderId")
    if order_id:
        return {"checkoutUrl": await orders_svc.booking_order_checkout_url(db, order_id)}
    return {"checkoutUrl": await booking_checkout_url(db, booking_id)}


async def pay_balance_link(db: Db, actor: Actor, booking_id: str, link: str | None) -> CheckoutLink:
    booking = await require_player_side(db, actor, booking_id, link, "pay")
    await records.require_booking(db, booking_id)
    booking_order_id = booking.get("orderId")
    order = await pay_orders.get_order(db, booking_order_id) if booking_order_id else None
    if order:
        owing = await db.query(queries_repo.ORDER_OWING_COUNT, [order.get("id")])
        if len(owing) > 1:
            return {"checkoutUrl": await orders_svc.booking_order_balance_url(db, order)}
    return {"checkoutUrl": await balance_checkout_url(db, booking_id)}
