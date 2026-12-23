from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.domains.bookings.repo import cancelling as repo
from app.domains.bookings.repo import commands as commands_repo
from app.domains.bookings.repo import records as booking_repo
from app.domains.bookings.repo.status import OPEN_STATUSES, SEAT_STATUSES
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.bookings.service.booking_updates import post_booking_cancelled_update, post_invite_cancelled_update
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
from app.domains.bookings.service.series_span import all_cancelled_text, cancelled_many_text, you_cancelled_text
from app.domains.bookings.service.settling import settle_end
from app.domains.bookings.service.terms import booking_card, cancellation_terms, owes_back, refunded_so_far
from app.domains.chat.service.group_events import post_group_lesson_cancelled
from app.domains.chat.service.threads import is_repeating_offering, session_thread
from app.domains.payments.service.direct import ask_back_text, claim_coach_text, claim_for, claim_left, claim_preview_text, sends_back_text, sent_claim_of
from app.domains.payments.service.orders import reshare_order
from app.domains.payments.service.refunds_due import paid_you_text
from app.domains.schedule.service.sessions import require_session
from app.domains.settlement.service.settlement import run_effects
from app.shared import time
from app.shared.fees import processing_fee_cents
from app.shared.format import cancel_done_text, format_money
from app.shared.names import first_name
from app.shared.wording import BOOKING_COPY, INVITE_COPY, MOVE_COPY, OFFERING_NOUNS

if TYPE_CHECKING:
    from app.domains.bookings.types import (
        Booking,
        CancelDayResult,
        CancellationTerms,
        CancelledBooking,
        SeriesCancelled,
        SeriesCancelledEntry,
        SessionCancelled,
    )
    from app.domains.payments.types import ClaimColumns, SentClaim
    from app.domains.schedule.types import SessionView


@dataclass
class RefundNotice:
    terms: CancellationTerms
    claim: SentClaim | None
    player_back: str
    coach_back: str
    payer_name: str


async def _notify_cancelled(t: Db, booking: Booking, session: SessionView, notice: RefundNotice, by_provider: bool) -> None:
    terms, claim, player_back, coach_back, payer_name = notice.terms, notice.claim, notice.player_back, notice.coach_back, notice.payer_name
    if by_provider:
        await notify_booker(
            t,
            dict(booking),
            "booking.removed",
            f"{session['providerName']} removed {booking['playerName']} from {session['title']}",
            f"{when(session)}. {text.trim(player_back) if claim else terms['summary']}",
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
        f"{session['title']}, {when(session)}.{' Late cancellation.' if terms['late'] else ''}{moved_free}{coach_back}",
    )


async def cancel_booking(t: Db, booking_id: str, *, by_provider: bool, waive_fee: bool | None = None, quiet: bool | None = None) -> CancelledBooking:
    locked = await lock_booking(t, booking_id)
    session = locked["session"]
    booking = locked["booking"]
    if booking["status"] not in OPEN_STATUSES:
        raise fail.conflict("This booking is already closed.")
    if clock.ms(as_dt(session["startsAt"])) <= clock.ms(clock.business_now()):
        if by_provider:
            raise fail.conflict("This session has started, so players can’t be removed. Mark attendance instead.", {"reason": "session_started"})
        raise fail.conflict("This session has started; ask the coach to update it.")
    claim_rows: ClaimColumns | None = await claim_for(t, "bookings", booking["id"])
    claim = sent_claim_of(claim_rows) if claim_rows else None
    card = await booking_card(t, booking["id"])
    terms = cancellation_terms(booking, session, by_provider=by_provider, waive_fee=waive_fee, claim=claim, card_fee_cents=card["cardFeeCents"])
    settled = await settle_end(t, booking, session, terms, "late_cancel_fee", by_provider)
    effects = settled["effects"]
    await close_booking(t, booking["id"], terms["newStatus"], settled["paymentStatus"])
    was_invite = booking["status"] == "invited"
    if by_provider and not quiet:
        if was_invite:
            await post_invite_cancelled_update(t, booking, dict(session))
        else:
            await post_booking_cancelled_update(t, booking, dict(session))
    order_id = booking.get("orderId")
    if order_id:
        await reshare_order(t, order_id)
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
    if quiet:
        if booking["status"] in SEAT_STATUSES:
            await promote_waitlist(t, session)
        updated = await get_booking(t, booking["id"])
        assert updated is not None
        return {"booking": updated, "terms": terms, "effects": effects}
    if not quiet:
        await _notify_cancelled(t, booking, session, RefundNotice(terms, claim, player_back, coach_back, payer_name), by_provider)
    if booking["status"] in SEAT_STATUSES:
        await promote_waitlist(t, session)
    updated = await get_booking(t, booking["id"])
    assert updated is not None
    return {"booking": updated, "terms": terms, "effects": effects}


async def cancel_family_series(t: Db, ids: list[str], primary_id: str) -> SeriesCancelled:
    effects = no_effects()
    done: list[SeriesCancelledEntry] = []
    for booking_id in ids:
        before = await get_booking(t, booking_id)
        assert before is not None
        refunded_before = await refunded_so_far(t, booking_id)
        result = await cancel_booking(t, booking_id, by_provider=False, quiet=True)
        add_effects(effects, result["effects"])
        done.append(
            {
                "booking": result["booking"],
                "before": before,
                "session": await require_session(t, before["sessionId"]),
                "terms": result["terms"],
                "cardBack": (await refunded_so_far(t, booking_id)) - refunded_before,
            }
        )
    first = next((d for d in done if d["booking"]["id"] == primary_id), done[0])
    sessions = [d["session"] for d in done]
    tz = first["session"]["timezone"]
    card = 0
    outside = 0
    late_card = 0
    credit_count = 0
    for d in done:
        card += d["cardBack"]
        outside += d["terms"]["outsideBackCents"] + d["terms"]["claimBackCents"]
        late_card += d["terms"]["feeCents"]
        if d["terms"]["returnCredit"]:
            credit_count += 1
    coach = first["session"]["providerName"]
    method = first["before"]["payMethod"]
    money = (
        " ".join(
            [
                p
                for p in [
                    text.fill(INVITE_COPY["refundingCard"], amount=format_money(card)) if card else None,
                    sends_back_text(coach, outside, method) if outside else None,
                    text.fill(INVITE_COPY["cancelPackageBack"], n=str(credit_count)) if credit_count else None,
                    text.fill(INVITE_COPY["cancelLateCard"], amount=format_money(late_card)) if late_card else None,
                ]
                if p
            ]
        )
        or INVITE_COPY["noCharge"]
    )
    if not first["before"]["playerId"]:
        self = True
    else:
        owner = await maybe_one(t, booking_repo.PLAYER_USER_BY_ID, [first["before"]["playerId"]])
        self = owner is not None and owner["userId"] == first["before"]["bookedByUserId"]
    payer_row = await maybe_one(t, booking_repo.USER_NAME_BY_ID, [first["before"]["bookedByUserId"]])
    payer_name = payer_row["name"] if payer_row else first["before"]["playerName"]
    await notify_booker(
        t,
        first["booking"],
        "booking.cancelled",
        you_cancelled_text("your" if self else f"{first_name(first['before']['playerName'])}’s", sessions, tz),
        money,
        f"booking.cancelled:series:{primary_id}",
    )
    send_back = f" {paid_you_text(payer_name, method)}. Send {first_name(payer_name)} {format_money(outside)} back." if outside else ""
    await notify_provider(
        t,
        first["session"],
        "booking.cancelled",
        cancelled_many_text(first["before"]["playerName"], first["session"]["kind"], sessions, tz),
        f"{first['session']['title']}.{send_back}",
        f"booking.cancelled:series-coach:{primary_id}",
    )
    return {"booking": first["booking"], "effects": effects, "summary": all_cancelled_text(sessions, tz)}


async def cancel_session(
    t: Db, provider_id: str, session_id: str, reason: str | None, *, quiet: bool | None = None, by_series: bool | None = None, announce: bool | None = None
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
    for booking in open_bookings:
        claim_rows: ClaimColumns | None = await claim_for(t, "bookings", booking["id"])
        claim = sent_claim_of(claim_rows) if claim_rows else None
        settled = await settle_end(t, booking, session, {"refundCents": booking["priceCents"], "returnCredit": True, "feeCents": 0}, "late_cancel_fee", True)
        add_effects(effects, settled["effects"])
        await close_booking(t, booking["id"], "cancelled", settled["paymentStatus"])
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
                f"{f'{reason}. ' if reason else ''}{session['providerName']} cancelled this {OFFERING_NOUNS[session['kind']]}.{money}",
                f"session.cancelled:{booking['id']}",
            )
        await owes_back(t, booking, claim, outside, "Lesson cancelled")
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
    await t.query(repo.SESSION_CANCELLED, [session_id, reason, bool(by_series)])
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


async def cancel_day(db: Db, provider_id: str, date: str, reason: str | None) -> CancelDayResult:
    tz_rows = await maybe_one(db, commands_repo.PROVIDER_TZ, [provider_id])
    tz = (tz_rows or {})["tz"]
    rows = await db.query(
        commands_repo.DAY_SESSIONS,
        [provider_id, time.zoned_to_utc(date, "00:00", tz), time.zoned_to_utc(time.add_days(date, 1), "00:00", tz), clock.business_now()],
    )
    ids = [r["id"] for r in rows]
    notified: int = 0
    for sid in ids:
        async with tx() as t:
            outcome = await cancel_session(t, provider_id, sid, reason or "Rained out", announce=True)
        added: int = outcome["notified"]
        notified += added
        await run_effects(db, outcome["effects"])
    return {"cancelled": len(ids), "notified": notified, "message": cancel_done_text(len(ids), notified)}
