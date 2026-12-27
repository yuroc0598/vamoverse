from __future__ import annotations

import sys
from dataclasses import dataclass
from importlib import import_module
from importlib.util import find_spec
from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.errors import AppError, fail
from app.domains.bookings.repo import cancelling as repo
from app.domains.bookings.repo import records as booking_repo
from app.domains.bookings.repo.status import OPEN_STATUSES, SEAT_STATUSES
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.bookings.service.blocks import close_invite_request
from app.domains.bookings.service.booking_updates import post_booking_cancelled_update
from app.domains.bookings.service.cancel_moves import end_requests_for_cancel, without_end_requests
from app.domains.bookings.service.records import (
    add_effects,
    as_dt,
    close_booking,
    get_booking,
    lock_booking,
    lock_session,
    no_effects,
    notify_booker,
    notify_provider,
    when,
)
from app.domains.bookings.service.settling import settle_end
from app.domains.bookings.service.terms import booking_card, cancellation_terms, owes_back
from app.domains.chat.service.group_events import post_group_lesson_cancelled
from app.domains.chat.service.invite_lines import post_invite_cancelled_line
from app.domains.chat.service.threads import is_repeating_offering, session_thread
from app.domains.payments.service.direct import ask_back_text, claim_coach_text, claim_for, claim_left, claim_preview_text, sent_claim_of
from app.domains.payments.service.orders import reshare_order
from app.domains.payments.service.refunds_due import paid_you_text
from app.shared.fees import processing_fee_cents
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.wording import BOOKING_COPY, CANCEL_REASON_LABELS, MOVE_COPY, OFFERING_NOUNS

if TYPE_CHECKING:
    from app.domains.bookings.types import (
        Booking,
        CancellationTerms,
        CancelledBooking,
        SessionCancelled,
        SessionCancelWhy,
    )
    from app.domains.payments.types import ClaimColumns, SentClaim
    from app.domains.schedule.types import SessionView
    from app.domains.settlement.types import Effects


@dataclass
class RefundNotice:
    terms: CancellationTerms
    claim: SentClaim | None
    player_back: str
    coach_back: str
    payer_name: str


async def _notify_cancelled(
    t: Db, booking: Booking, session: SessionView, notice: RefundNotice, by_provider: bool, reason_key: str | None = None, note: str | None = None
) -> None:
    terms, claim, player_back, coach_back, payer_name = notice.terms, notice.claim, notice.player_back, notice.coach_back, notice.payer_name
    reason = ""
    if reason_key and reason_key in CANCEL_REASON_LABELS:
        reason = f" Reason: {CANCEL_REASON_LABELS[reason_key]}."
        if note:
            reason += f" {note}"
    if by_provider:
        await notify_booker(
            t,
            dict(booking),
            "booking.removed",
            f"{session['providerName']} removed {booking['playerName']} from {session['title']}",
            f"{when(session)}. {text.trim(player_back) if claim else terms['summary']}{reason}",
        )
        if coach_back:
            await notify_provider(
                t,
                session,
                "payment.refund_directly",
                f"Send {booking['playerName']} money back",
                f"{session['title']}, {when(session)}.{coach_back}",
                f"payment.refund_directly:{booking['id']}",
            )
        return
    await notify_booker(
        t,
        dict(booking),
        "booking.cancelled",
        f"Cancelled: {session['title']}",
        f"{when(session)}. {text.trim(player_back) or terms['summary'] if claim else terms['summary']}",
    )
    if booking.get("movedByCoach"):
        if booking["paymentStatus"] == "paid" and terms["refundCents"] > 0:
            fee_share = booking.get("feeShareCents")
            share = fee_share if fee_share is not None else processing_fee_cents(booking["priceCents"])
            moved_card = text.fill(BOOKING_COPY["movedFreeCard"], amount=format_money(terms["refundCents"] + share))
            moved_free = f" {text.fill(moved_card, payer=first_name(payer_name))}"
        else:
            moved_free = f" {BOOKING_COPY['movedFreeCoach']}"
    else:
        moved_free = ""
    await notify_provider(
        t,
        session,
        "booking.cancelled",
        f"{booking['playerName']} cancelled",
        f"{session['title']}, {when(session)}.{' Late cancellation.' if terms['late'] else ''}{moved_free}{coach_back}{reason}",
    )


async def announce_family_cancel(t: Db, booking_ids: list[str], reason_key: str | None, note: str | None = None) -> bool:
    name = "app.domains.chat.service.family_cancel"
    if name not in sys.modules and find_spec(name) is None:
        return False
    reason = {"key": reason_key, "label": CANCEL_REASON_LABELS[reason_key], "note": note} if reason_key and reason_key in CANCEL_REASON_LABELS else None
    mod = import_module(name)
    await mod.post_family_cancelled(t, booking_ids, reason)
    return True


async def _bill_total_if_mine(t: Db, booking: Booking) -> int | None:
    if booking.get("orderId") and booking.get("payMethod") == "card" and booking.get("paymentStatus") in ("due", "failed"):
        [row] = await t.query(repo.BILL_TOTAL, [booking["orderId"]])
        return row["total"]
    return None


async def _freeze_bill_drop(t: Db, booking: Booking, before: int | None) -> None:
    if before is None:
        return
    [after] = await t.query(repo.BILL_TOTAL, [booking["orderId"]])
    await t.query(repo.SET_CANCEL_BILL_DROP, [booking["id"], max(0, before - after["total"])])


async def _end_invite_request(t: Db, booking: Booking) -> None:
    if booking["status"] == "invited":
        await close_invite_request(t, booking["id"], "ended")


async def _stamp_cancel_marks(t: Db, booking_id: str, claim: SentClaim | None, reason_key: str | None, note: str | None) -> None:
    if reason_key:
        await t.query(repo.SET_CANCEL_REASON, [booking_id, reason_key, note])
    if claim:
        await t.query(repo.SET_CANCEL_REPORTED, [booking_id, claim["amountCents"], claim["method"]])


async def cancel_booking(
    t: Db,
    booking_id: str,
    *,
    by_provider: bool,
    waive_fee: bool | None = None,
    quiet: bool | None = None,
    reason_key: str | None = None,
    note: str | None = None,
    cancelled_by: str | None = None,
) -> CancelledBooking:
    locked = await lock_booking(t, booking_id)
    session, booking = locked["session"], locked["booking"]
    if booking["status"] not in OPEN_STATUSES:
        raise fail.conflict("This booking is already closed.", {"reason": "booking_cancelled"})
    if clock.ms(as_dt(session["startsAt"])) <= clock.ms(clock.business_now()):
        if by_provider:
            raise fail.conflict("This session has started, so players can’t be removed. Mark attendance instead.", {"reason": "session_started"})
        raise fail.conflict("This session has started; ask the coach to update it.", {"reason": "session_started"})
    claim_rows: ClaimColumns | None = await claim_for(t, "bookings", booking["id"])
    claim = sent_claim_of(claim_rows) if claim_rows else None
    card = await booking_card(t, booking["id"])
    fee_cents, card_cents = card["cardFeeCents"], card["cardCents"]
    terms = cancellation_terms(booking, session, by_provider=by_provider, waive_fee=waive_fee, claim=claim, card_fee_cents=fee_cents, card_cents=card_cents)
    bill_before = await _bill_total_if_mine(t, booking)
    settled = await settle_end(t, booking, session, terms, "late_cancel_fee", by_provider)
    effects = settled["effects"]
    await close_booking(t, booking["id"], terms["newStatus"], settled["paymentStatus"], cancelled_by)
    await _stamp_cancel_marks(t, booking["id"], claim, reason_key, note)
    ended_by = session["providerUserId"] if by_provider else booking["bookedByUserId"]
    await end_requests_for_cancel(t, effects, booking, None, ended_by)
    was_invite = booking["status"] == "invited"
    await _end_invite_request(t, booking)
    if by_provider and not quiet:
        if was_invite:
            await post_invite_cancelled_line(t, booking["id"])
        else:
            await post_booking_cancelled_update(t, booking, dict(session))
    order_id = booking.get("orderId")
    if order_id:
        await reshare_order(t, order_id)
    await _freeze_bill_drop(t, booking, bill_before)
    if by_provider:
        await t.query(repo.REMOVED_BY_PROVIDER, [booking["id"], booking["status"] == "invited"])
    claim_back = terms["claimBackCents"]
    player_back = f" {claim_preview_text(session['providerName'], claim, claim_back)}" if claim else ""
    payer_row = await maybe_one(t, booking_repo.USER_NAME_BY_ID, [booking["bookedByUserId"]])
    payer_name = payer_row["name"] if payer_row else booking["playerName"]
    if claim:
        coach_back = claim_coach_text(first_name(payer_name), claim, claim_back)
    elif terms["outsideBackCents"]:
        coach_back = f" {paid_you_text(payer_name, booking['payMethod'])}. Send {first_name(payer_name)} {format_money(terms['outsideBackCents'])} back."
    else:
        coach_back = ""
    kept_some = claim_back < claim["amountCents"] if claim else terms["outsideBackCents"] < booking["priceCents"]
    await owes_back(
        t,
        booking,
        claim,
        claim_back if claim else terms["outsideBackCents"],
        "You removed them"
        if by_provider
        else ("Cancelled late, you keep the fee" if terms["late"] and kept_some else "Cancelled late" if terms["late"] else "Cancelled"),
    )
    if claim and claim_back:
        await t.query(booking_repo.SENT_BACK_BUMP, [booking["id"], claim_back])
    if quiet:
        if booking["status"] in SEAT_STATUSES:
            await promote_waitlist(t, session)
        updated = await get_booking(t, booking["id"])
        assert updated is not None
        return {"booking": updated, "terms": terms, "effects": effects}
    await _notify_cancelled(t, booking, session, RefundNotice(terms, claim, player_back, coach_back, payer_name), by_provider, reason_key, note)
    if booking["status"] in SEAT_STATUSES:
        await promote_waitlist(t, session)
    updated = await get_booking(t, booking["id"])
    assert updated is not None
    return {"booking": updated, "terms": terms, "effects": effects}


async def _close_session_booking(t: Db, booking: Booking, session: SessionView, effects: Effects, why_told: str, quiet: bool | None) -> None:
    claim_rows: ClaimColumns | None = await claim_for(t, "bookings", booking["id"])
    claim = sent_claim_of(claim_rows) if claim_rows else None
    settled = await settle_end(t, booking, session, {"refundCents": booking["priceCents"], "returnCredit": True, "feeCents": 0}, "late_cancel_fee", True)
    add_effects(effects, settled["effects"])
    await close_booking(t, booking["id"], "cancelled", settled["paymentStatus"], session["providerUserId"])
    if booking["status"] == "offered":
        from app.domains.todo.service.offer_endings import write_offer_ended

        await write_offer_ended(t, "cancelled", booking_id=booking["id"])
    if claim:
        await t.query(repo.SET_CANCEL_REPORTED, [booking["id"], claim["amountCents"], claim["method"]])
    if not quiet:
        await post_booking_cancelled_update(t, booking, dict(session))
    if booking["paymentStatus"] == "paid_external":
        outside = booking["priceCents"]
    elif claim:
        outside = claim_left(claim)
    else:
        outside = 0
    if booking["paymentStatus"] == "paid":
        money = " You’ll get a full refund."
    elif booking["paymentStatus"] == "credit":
        money = " It goes back on your package."
    else:
        money = ask_back_text(session["providerName"], outside, booking["payMethod"])
    if not quiet:
        await notify_booker(
            t,
            booking,
            "session.cancelled",
            f"Cancelled: {session['title']}, {when(session)}",
            f"{f'{why_told} ' if why_told else ''}{session['providerName']} cancelled this {OFFERING_NOUNS[session['kind']]}.{money}",
            f"session.cancelled:{booking['id']}",
        )
    await owes_back(t, booking, claim, outside, "Session cancelled" if session["kind"] == "hitting" else "Lesson cancelled")
    if claim and outside:
        await t.query(booking_repo.SENT_BACK_BUMP, [booking["id"], outside])
    if outside > 0:
        if claim:
            why = claim_coach_text(booking["playerName"], claim, claim["amountCents"])
        else:
            why = f" {paid_you_text(booking['playerName'], booking['payMethod'])}. Send them {format_money(outside)} back."
        await notify_provider(
            t,
            session,
            "payment.refund_directly",
            f"Send {booking['playerName']} money back",
            f"{session['title']}, {when(session)}.{why}",
            f"payment.refund_directly:{booking['id']}",
        )


async def cancel_session(
    t: Db,
    provider_id: str,
    session_id: str,
    reason: str | None,
    *,
    quiet: bool | None = None,
    by_series: bool | None = None,
    announce: bool | None = None,
    why: SessionCancelWhy | None = None,
) -> SessionCancelled:
    session = await lock_session(t, session_id)
    if session["providerId"] != provider_id:
        raise fail.not_found("Session")
    if session["status"] != "scheduled":
        raise fail.conflict("This session is not scheduled.")
    if clock.ms(as_dt(session["endsAt"])) <= clock.ms(clock.business_now()):
        raise fail.conflict("This session has ended, so it can’t be cancelled.", {"reason": "session_ended"})
    effects = no_effects()
    open_bookings = await t.query(repo.OPEN_BOOKINGS, [session_id, list(OPEN_STATUSES)])
    reason_key = (why or {}).get("reasonKey")
    note = (why or {}).get("note")
    if (why or {}).get("require") and open_bookings and not reason_key and not reason:
        raise AppError(
            "invalid_input",
            "Choose a reason first.",
            {"reason": "reason_required", "field": "reasonKey", "fields": [{"path": "reasonKey", "message": "Choose a reason first."}]},
        )
    why_told = ""
    if reason_key and reason_key in CANCEL_REASON_LABELS:
        why_told = f"Reason: {CANCEL_REASON_LABELS[reason_key]}."
        if note:
            why_told += f" {note}"
    elif reason:
        why_told = f"{reason}."
    for booking in open_bookings:
        await _close_session_booking(t, booking, session, effects, why_told, quiet)
    await t.query(repo.SESSION_CANCELLED, [session_id, reason, bool(by_series), reason_key, note])
    await end_requests_for_cancel(t, effects, None, session_id, session["providerUserId"])
    if (
        announce
        and open_bookings
        and (session["kind"] == "group" or session["kind"] == "semi_private")
        and await is_repeating_offering(t, session["offeringId"])
    ):
        await session_thread(
            t,
            {
                "id": session_id,
                "offeringId": session["offeringId"],
                "providerId": session["providerId"],
                "title": session["title"],
                "audience": session["audience"],
                "startsAt": session["startsAt"],
                "timezone": session["timezone"],
            },
        )
    if announce:
        await post_group_lesson_cancelled(t, session, [b["bookedByUserId"] for b in open_bookings])
    return {"notified": len(open_bookings), "effects": effects}


async def decline_move(t: Db, booking_id: str) -> CancelledBooking:
    pending = await t.query(repo.DECLINE_MOVE_PENDING, [booking_id, list(OPEN_STATUSES)])
    if not pending:
        raise fail.conflict(MOVE_COPY["nothingToAnswer"], {"reason": "nothing_to_answer"})
    result = await cancel_booking(t, booking_id, by_provider=False)
    await t.query(repo.DECLINE_MOVE_MARK, [booking_id, clock.business_now()])
    return result


async def cancel_for_move(t: Db, booking_id: str) -> CancelledBooking:
    await t.query(repo.MARK_MOVED_BY_COACH, [booking_id])
    with without_end_requests():
        return await cancel_booking(t, booking_id, by_provider=False, quiet=True)


async def cancel_decline_no_charge(t: Db, booking_id: str) -> CancelledBooking:
    with without_end_requests():
        result = await cancel_booking(t, booking_id, by_provider=False, waive_fee=True, quiet=True)
    if result["booking"]["status"] == "late_cancelled":
        await t.query(repo.MARK_CANCELLED, [booking_id])
        updated = await get_booking(t, booking_id)
        assert updated is not None
        return {**result, "booking": updated}
    return result
