from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from app.core import clock, text
from app.core import json as codec
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.accounts.service.first_join import record_booking_first_join
from app.domains.bookings.repo import paid as repo
from app.domains.bookings.repo import placing as placing_repo
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.bookings.service.booking_updates import post_confirm_update_or_system, post_payment_received_update
from app.domains.bookings.service.charges import on_balance_paid
from app.domains.bookings.service.invites import confirmed_notice, mark_invite_notices_done
from app.domains.bookings.service.owed import reconcile_booking_claim
from app.domains.bookings.service.placing import accept_invite, confirm_repeat, tell_booked
from app.domains.bookings.service.records import (
    BALANCE_STATUSES,
    add_effects,
    as_dt,
    booking_lite,
    get_booking,
    lock_booking,
    no_effects,
    notify_booker,
    notify_provider,
    one_on_one_clash,
    seat_genders,
    when,
)
from app.domains.bookings.service.series_span import confirmed_many_text, paying_text
from app.domains.payments.service.core import request_refund
from app.domains.payments.service.paid_fix import check_outside_method
from app.domains.payments.service.receipts import cancel_open_payments, claim_key, record_receipt
from app.domains.schedule.service.sessions import require_session
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time
from app.shared.wording import CLAIMS_COPY, ORDER_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking
    from app.domains.payments.types import Payment
    from app.domains.schedule.types import SessionView
    from app.domains.settlement.types import Effects


async def mark_paid_externally(
    t: Db, provider_id: str, booking_id: str, method: Literal["venmo", "zelle", "cash"] | None = None, quiet: bool = False
) -> Booking:
    locked = await lock_booking(t, booking_id, provider_id)
    booking: Booking = locked["booking"]
    session: SessionView = locked["session"]
    if booking["paymentStatus"] not in ("due", "failed", "charging") or booking["status"] not in BALANCE_STATUSES:
        raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
    check_outside_method(
        session["methods"],
        method,
        booking["paymentStatus"] == "failed"
        or booking["paymentStatus"] == "charging"
        or (booking["payMethod"] == "card" and clock.ms(as_dt(session["startsAt"])) <= clock.ms(clock.business_now())),
    )
    before = await maybe_one(t, repo.SNAPSHOT, [booking_id])
    assert before is not None
    payments = await cancel_open_payments(t, "booking_id", booking_id)
    owed = await maybe_one(t, repo.MARK_EXTERN_OWED, [booking_id])
    assert owed is not None
    receipt_id = await record_receipt(
        t,
        provider_id=provider_id,
        target={"bookingId": booking_id},
        amount_cents=owed["cents"],
        method=method if method is not None else owed["method"],
        claim_key=claim_key({"bookingId": booking_id}, owed["claimAt"]) if owed["claimAt"] else None,
    )
    undo = {**before, "receiptId": receipt_id, "payments": payments}
    await t.query(repo.MARK_EXTERN_PAID, [booking_id, codec.text(undo)])
    if method:
        await t.query(repo.MARK_EXTERN_METHOD, [booking_id, method])
    how = method if method is not None else owed["method"]
    if not quiet and owed["claimAt"] and how and how != "card":
        await notify_booker(
            t,
            dict(booking),
            "payment.received",
            f"Payment received: {session['title']}",
            text.fill(
                CLAIMS_COPY["gotIt"],
                coach=first_name(session["providerName"]),
                amount=format_money(owed["cents"]),
                method=PAY_METHOD_LABELS[how],
                what=session["title"],
            ),
            f"payment.got:{receipt_id}",
        )
    await post_payment_received_update(t, booking, dict(session), owed["cents"])
    updated = await get_booking(t, booking_id)
    assert updated is not None
    return updated


async def _confirm_series(
    t: Db, booking: Booking, session: SessionView, payment: Payment, kind: Literal["paid", "card_saved"], effects: Effects, also_confirmed: list[SessionView]
) -> None:
    series_on = False
    if kind == "card_saved" and booking["status"] in ("invited", "held"):
        series_row = await maybe_one(t, repo.ON_PAID_ACCEPT_SERIES, [payment["id"]])
        series_on = series_row is not None and bool(series_row["on"])
    series = series_on and booking["status"] == "invited"
    if series_on and booking["status"] == "held":
        add_effects(effects, await confirm_repeat(t, booking, session, payment["id"], also_confirmed))
    if not series:
        return
    others = await t.query(repo.ON_PAID_SERIES_INVITED, [booking["offeringId"], booking["playerId"], booking["id"]])
    skipped: list[str] = []
    for o in others:
        await t.query(placing_repo.SAVEPOINT_ACQUIRE, [])
        try:
            accepted = await accept_invite(t, o["id"], booking["payMethod"])
            add_effects(effects, accepted["effects"])
            if accepted["booking"]["status"] == "confirmed":
                also_confirmed.append(accepted["session"])
            await t.query(placing_repo.SAVEPOINT_RELEASE, [])
        except Exception:
            await t.query(placing_repo.SAVEPOINT_ROLLBACK, [])
            await t.query(placing_repo.SAVEPOINT_RELEASE, [])
            sibling_booking = await get_booking(t, o["id"])
            assert sibling_booking is not None
            missed = await require_session(t, sibling_booking["sessionId"])
            skipped.append(format_date_time(missed["startsAt"], missed["timezone"], {"weekday": None, "hour": None, "minute": None}))
    if skipped:
        total = len(others) + 1
        await notify_booker(
            t,
            dict(booking),
            "booking.partly_confirmed",
            f"{total - len(skipped)} of {total} lessons confirmed",
            f"{', '.join(skipped)} couldn’t be confirmed; ask {first_name(session['providerName'])}.",
            f"booking.partly_confirmed:{payment['id']}",
        )


async def _notify_paid_provider(t: Db, booking: Booking, session: SessionView, also_confirmed: list[SessionView]) -> None:
    if also_confirmed:
        current = await get_booking(t, booking["id"])
        assert current is not None
        paying = paying_text(dict(current), session["cancelWindowHours"])
        await notify_provider(
            t,
            session,
            "booking.new",
            confirmed_many_text(booking["playerName"], session["kind"], [dict(session), *[dict(s) for s in also_confirmed]], session["timezone"], paying),
            session["title"],
            f"booking.new:{booking['id']}",
        )
    elif booking["status"] == "invited":
        notice = await confirmed_notice(t, booking, session)
        await notify_provider(t, session, "booking.new", notice["title"], notice["body"], f"booking.new:{booking['id']}")
    else:
        current = await get_booking(t, booking["id"])
        assert current is not None
        paying = paying_text(dict(current))
        await notify_provider(
            t,
            session,
            "booking.new",
            f"{booking['playerName']} booked",
            f"{session['title']}, {when(session)}{f' · {paying}' if paying else ''}.",
            f"booking.new:{booking['id']}",
        )


async def _refund_seatless(t: Db, booking: Booking, session: SessionView, payment: Payment, effects: Effects) -> None:
    await request_refund(t, payment["id"], payment["amountCents"], {"withFee": True})
    effects["refunds"].append(payment["id"])
    await t.query(repo.ON_PAID_REFUND_UPDATE, [booking["id"]])
    await notify_booker(
        t,
        dict(booking),
        "booking.refunded",
        f"Refunded: {session['title']}",
        "The spot was taken before your payment finished, so we refunded you in full.",
    )


async def on_booking_paid(t: Db, payment: Payment, kind: Literal["paid", "card_saved"], quiet: bool = False) -> Effects:
    effects = no_effects()
    if not payment["bookingId"]:
        return effects
    if not await get_booking(t, payment["bookingId"]):
        return effects
    locked = await lock_booking(t, payment["bookingId"])
    session: SessionView = locked["session"]
    booking: Booking = locked["booking"]
    payment_status = "paid" if kind == "paid" else "due"
    holding = booking["status"] in ("held", "offered", "invited")
    if kind == "paid" and not holding and booking["status"] in BALANCE_STATUSES:
        return await on_balance_paid(t, payment, booking, session)
    seat_free = len(await seat_genders(t, session["id"])) < session["capacity"]
    other_open = await maybe_one(t, placing_repo.other_open_sql(), [session["id"], booking["playerId"], booking["id"], list(OPEN_STATUSES)])
    can_take_seat = holding or (
        booking["status"] == "expired"
        and seat_free
        and not other_open
        and session["status"] == "scheduled"
        and clock.ms(as_dt(session["startsAt"])) > clock.ms(clock.business_now())
        and not await one_on_one_clash(t, session)
    )
    if can_take_seat:
        await t.query(repo.ON_PAID_UPDATE, [booking["id"], payment_status])
        await record_booking_first_join(t, booking["id"], booking["status"])
        also_confirmed: list[SessionView] = []
        await _confirm_series(t, booking, session, payment, kind, effects, also_confirmed)
        if booking["status"] == "invited":
            await mark_invite_notices_done(t, booking)
        if not booking.get("orderId"):
            await post_confirm_update_or_system(t, [booking_lite(booking)], dict(session), "family")
        if not quiet:
            await notify_booker(
                t,
                dict(booking),
                "booking.confirmed",
                f"You’re booked: {session['title']}",
                f"{when(session)}{f' at {session["locationName"]}' if session['locationName'] else ''}.",
                f"booking.confirmed:{booking['id']}",
            )
        if quiet:
            await reconcile_booking_claim(t, booking["id"], by_card=True)
            return effects
        await _notify_paid_provider(t, booking, session, also_confirmed)
    elif kind == "paid" and booking["status"] != "confirmed":
        await _refund_seatless(t, booking, session, payment, effects)
    await reconcile_booking_claim(t, booking["id"], by_card=True)
    return effects


async def _refuse_order(
    t: Db, session: SessionView, remaining: list[Booking], payments: list[Payment], kind: Literal["paid", "card_saved"], effects: Effects
) -> Effects:
    for p in payments:
        if kind == "paid" and p["amountCents"] > 0:
            await request_refund(t, p["id"], p["amountCents"], {"withFee": True})
            effects["refunds"].append(p["id"])
    await t.query(placing_repo.ON_ORDER_EXPIRE_UPDATE, [[b["id"] for b in remaining], kind == "paid"])
    await promote_waitlist(t, session)
    await notify_booker(
        t,
        dict(remaining[0]),
        "booking.refunded" if kind == "paid" else "booking.expired",
        text.fill(ORDER_COPY["refundedTitle"], title=session["title"]),
        ORDER_COPY["refundedBody"] if kind == "paid" else ORDER_COPY["spotsGoneBody"],
        f"order.refunded:{payments[0]['id']}",
    )
    return effects


async def on_booking_order_paid(t: Db, order_payments: list[Payment], kind: Literal["paid", "card_saved"]) -> Effects:
    effects = no_effects()
    found = [await get_booking(t, p["bookingId"], for_update=True) if p["bookingId"] else None for p in order_payments]
    if any(b is None for b in found):
        for p in order_payments:
            add_effects(effects, await on_booking_paid(t, p, kind))
        return effects
    bookings = [b for b in found if b is not None]
    session = await require_session(t, bookings[0]["sessionId"])

    def holding(b: Booking) -> bool:
        return b["status"] in ("held", "offered", "invited")

    if kind == "paid" and all(not holding(b) and b["status"] in BALANCE_STATUSES for b in bookings):
        for p in order_payments:
            add_effects(effects, await on_booking_paid(t, p, kind))
        return effects
    dropped = [b for b in bookings if not holding(b) and b["status"] != "expired"]
    if dropped:
        for b in dropped:
            p = next(x for x in order_payments if x["bookingId"] == b["id"])
            if kind == "paid" and p["amountCents"] > 0:
                await request_refund(t, p["id"], p["amountCents"], {"withFee": True})
                effects["refunds"].append(p["id"])
                await notify_booker(
                    t,
                    dict(b),
                    "booking.refunded",
                    text.fill(ORDER_COPY["droppedTitle"], name=first_name(b["playerName"])),
                    text.fill(ORDER_COPY["droppedBody"], name=first_name(b["playerName"]), amount=format_money(p["amountCents"] + p["processingFeeCents"])),
                    f"order.dropped:{p['id']}",
                )
    dropped_ids = {b["id"] for b in dropped}
    payments = [p for p in order_payments if not any(b["id"] == p["bookingId"] for b in dropped)]
    remaining = [b for b in bookings if b["id"] not in dropped_ids]
    if not remaining:
        return effects
    lapsed = [b for b in remaining if not holding(b)]
    ok = True
    if lapsed:
        free = session["capacity"] - len(await seat_genders(t, session["id"]))
        others = await t.query(
            placing_repo.ON_ORDER_LAPSED, [session["id"], [b["playerId"] for b in lapsed], [b["id"] for b in remaining], list(OPEN_STATUSES)]
        )
        ok = (
            free >= len(lapsed)
            and not others
            and session["status"] == "scheduled"
            and clock.ms(as_dt(session["startsAt"])) > clock.ms(clock.business_now())
            and not await one_on_one_clash(t, session)
        )
    if not ok:
        return await _refuse_order(t, session, remaining, payments, kind, effects)
    if kind == "paid":
        for p in payments:
            await t.query(placing_repo.ON_ORDER_FEE_SHARE, [p["bookingId"], p["processingFeeCents"]])
    for p in payments:
        add_effects(effects, await on_booking_paid(t, p, kind, True))
    done = [await get_booking(t, b["id"]) for b in remaining]
    if all(b is not None and b["status"] == "confirmed" for b in done):
        await tell_booked(t, session, [b for b in done if b is not None])
    return effects
