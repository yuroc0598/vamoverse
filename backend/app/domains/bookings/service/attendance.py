from __future__ import annotations

from typing import TYPE_CHECKING, Any, Literal

from app.core import clock, text
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.isolate import for_each_isolated
from app.domains.bookings.repo import attendance as repo
from app.domains.bookings.repo import charges as charges_repo
from app.domains.bookings.service.owed import reconcile_booking_claim
from app.domains.bookings.service.records import (
    add_effects,
    as_dt,
    get_booking,
    lock_own_booking,
    lock_session,
    no_effects,
    notify_booker,
    notify_provider,
    pct,
    when,
)
from app.domains.bookings.service.settling import cancel_pending_charges, cancel_pending_checkouts, charge_later, settle_end
from app.domains.bookings.service.terms import missed_title, owes_back
from app.domains.payments.service.claim_checks import open_claim_check
from app.domains.payments.service.direct import ask_back_text, claim_coach_text, claim_preview_text, sent_claim_of
from app.domains.payments.service.direct import claim_for as direct_claim_for
from app.domains.payments.service.refunds_due import paid_you_text
from app.domains.schedule.service.sessions import require_session
from app.domains.students.service.block_reviews import booking_settlement_held
from app.shared.fees import processing_fee_cents
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.pay_methods import collection_of
from app.shared.wording import NO_SHOW_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.bookings.types import AttendanceMarked, Booking
    from app.domains.payments.types import ClaimColumns, SentClaim
    from app.domains.schedule.types import SessionView
    from app.domains.settlement.types import Effects


async def _apply_claim_no_show(t: Db, booking: Booking, effects: Effects, kept_fee: int) -> str:
    checkouts = await cancel_pending_checkouts(t, booking["id"])
    effects["checkouts"] = [*effects.get("checkouts", []), *checkouts]
    await t.query(repo.CLAIM_UPDATE, [booking["id"], kept_fee])
    return "paid_external" if kept_fee > 0 else "waived"


async def _charge_card_after(t: Db, booking: Booking, session: SessionView, effects: Effects, outcome: Literal["no_show", "attended"], waive_fee: bool) -> str:
    if booking["paymentStatus"] == "failed":
        await t.query(charges_repo.CHARGE_RESULT_CANCEL, [booking["id"]])
    amount = booking["priceCents"] if outcome == "attended" else (0 if waive_fee else pct(booking["priceCents"], session["noShowFeePct"]))
    if amount <= 0:
        return "waived"
    if await booking_settlement_held(t, booking["id"]):
        return "due"
    return await charge_later(t, booking, session, "booking" if outcome == "attended" else "no_show_fee", amount, effects)


async def _apply_direct_no_show(t: Db, booking: Booking, effects: Effects, kept_fee: int) -> str:
    checkouts = await cancel_pending_checkouts(t, booking["id"])
    effects["checkouts"] = [*effects.get("checkouts", []), *checkouts]
    await t.query(charges_repo.SET_BALANCE_DUE, [booking["id"], kept_fee if kept_fee > 0 and kept_fee < booking["priceCents"] else None])
    return "due" if kept_fee > 0 else "waived"


async def _reopen_attended(t: Db, booking: Booking, effects: Effects) -> str:
    await t.query(repo.ATTEND_REOPEN_DELETE, [f"booking.no_show:{booking['id']}:%"])
    checkouts = await cancel_pending_checkouts(t, booking["id"])
    effects["checkouts"] = [*effects.get("checkouts", []), *checkouts]
    claimed = await maybe_one(t, repo.ATTEND_CLAIMED_SELECT, [booking["id"]])
    if claimed and not claimed["sentBack"]:
        await t.query(repo.ATTEND_DELETE_REFUNDS, [booking["id"]])
        await t.query(repo.ATTEND_DELETE_NOTIFS, [booking["id"]])
        await t.query(repo.ATTEND_SET_EXTERNAL, [booking["id"]])
        return "paid_external"
    await t.query(repo.ATTEND_SET_DUE, [booking["id"]])
    return "due"


async def _settle_no_show(t: Db, booking: Booking, session: SessionView, effects: Effects, waive_fee: bool) -> str:
    keep = 0 if waive_fee else session["noShowFeePct"]
    settled = await settle_end(
        t,
        booking,
        session,
        {"refundCents": booking["priceCents"] - pct(booking["priceCents"], keep), "returnCredit": keep == 0, "feeCents": 0},
        "no_show_fee",
        False,
    )
    add_effects(effects, settled["effects"])
    return booking["paymentStatus"] if settled["paymentStatus"] == "none" else settled["paymentStatus"]


async def _notify_claim_no_show(t: Db, booking: Booking, session: SessionView, claim: SentClaim, claim_back: int, kept_fee: int) -> None:
    fee_line = f"No-show fee: {format_money(kept_fee)}." if kept_fee else "No fee this time."
    await notify_booker(
        t,
        dict(booking),
        "booking.no_show",
        missed_title(booking, session),
        f"{when(session)}. {fee_line} {claim_preview_text(session['providerName'], claim, claim_back)}",
        f"booking.no_show:{booking['id']}:{kept_fee}",
    )
    await notify_provider(
        t,
        session,
        "payment.claim_check",
        f"{booking['playerName']} didn’t show up",
        f"{session['title']}, {when(session)}.{claim_coach_text(booking['playerName'], claim, claim_back)}",
        f"payment.claim_check:{booking['id']}",
    )


async def _notify_outside_no_show(t: Db, booking: Booking, session: SessionView, outside_back: int, kept_fee: int) -> None:
    await owes_back(t, booking, None, outside_back, "Didn’t show up, you keep the fee" if kept_fee > 0 else "Didn’t show up")
    fee_line = f"No-show fee: {format_money(kept_fee)}, kept from what you paid." if kept_fee else "No fee this time."
    await notify_booker(
        t,
        dict(booking),
        "booking.no_show",
        missed_title(booking, session),
        f"{when(session)}. {fee_line}{ask_back_text(session['providerName'], outside_back, booking['payMethod'])}",
        f"booking.no_show:{booking['id']}:{kept_fee}",
    )
    if outside_back:
        you_text = paid_you_text(booking["playerName"], booking["payMethod"], booking["priceCents"])
        back_line = f"{booking['playerName']} didn’t show up. {you_text}; send them {format_money(outside_back)} back."
        await notify_provider(
            t,
            session,
            "payment.refund_directly",
            f"Send {booking['playerName']} money back",
            f"{session['title']}, {when(session)}. {back_line}",
            f"payment.refund_directly:{booking['id']}",
        )


async def _notify_plain_no_show(t: Db, booking: Booking, session: SessionView, waive_fee: bool, collection: str, kept_fee: int) -> None:
    fee_cents = pct(booking["priceCents"], session["noShowFeePct"])
    charged_by_card = booking["paymentStatus"] in ("due", "failed") and collection == "card_after"
    if booking["payMethod"] == "cash":
        how = " in cash"
    elif booking["payMethod"] and booking["payMethod"] != "card":
        how = f" by {PAY_METHOD_LABELS[booking['payMethod']]}"
    else:
        how = ""
    fee = 0 if waive_fee else fee_cents
    back = max(0, booking["priceCents"] - fee)
    if booking["paymentStatus"] == "paid":
        card_back = text.fill(NO_SHOW_COPY["noticeCardBack"], amount=format_money(back)) if back else NO_SHOW_COPY["noticeNothingMore"]
        fee_line = f"{text.fill(NO_SHOW_COPY['noticeCovered'], fee=format_money(fee))} {card_back}" if fee else f"{NO_SHOW_COPY['noticeNone']} {card_back}"
    elif booking["paymentStatus"] == "credit":
        fee_line = NO_SHOW_COPY["noticePackageUsed"] if fee else f"{NO_SHOW_COPY['noticeNone']} {NO_SHOW_COPY['noticePackageBack']}"
    elif not fee:
        fee_line = NO_SHOW_COPY["noticeNone"]
    elif charged_by_card:
        fee_line = text.fill(NO_SHOW_COPY["noticeCard"], fee=format_money(fee_cents), total=format_money(fee_cents + processing_fee_cents(fee_cents)))
    else:
        fee_line = text.fill(NO_SHOW_COPY["noticeDirect"], fee=format_money(fee_cents), coach=first_name(session["providerName"]), how=how)
    await notify_booker(
        t, dict(booking), "booking.no_show", missed_title(booking, session), f"{when(session)}. {fee_line}", f"booking.no_show:{booking['id']}:{kept_fee}"
    )


async def mark_attendance(t: Db, provider_id: str, booking_id: str, outcome: Literal["no_show", "attended"], waive_fee: bool = False) -> AttendanceMarked:
    locked = await lock_own_booking(t, provider_id, booking_id)
    if locked["paymentStatus"] == "charging" and outcome == "no_show":
        await cancel_pending_charges(t, locked["id"])
    booking: Booking = {**locked, "paymentStatus": "due" if locked["paymentStatus"] == "charging" and outcome == "no_show" else locked["paymentStatus"]}
    session = await require_session(t, booking["sessionId"])
    if clock.ms(as_dt(session["startsAt"])) > clock.ms(clock.business_now()):
        raise fail.conflict("Mark attendance once it starts.")
    if booking["status"] not in ("confirmed", "attended", "no_show"):
        raise fail.conflict("Only booked players can be marked.")
    if booking["status"] == outcome:
        return {"booking": booking, "effects": no_effects()}
    collection = collection_of(pay_method=booking["payMethod"], card_timing=booking["cardTiming"])
    direct = collection == "direct" or collection == "none"
    reopen_waived = booking["status"] == "no_show" and booking["paymentStatus"] == "waived" and direct
    if (
        booking["status"] != "confirmed"
        and not reopen_waived
        and (booking["payMethod"] == "card" or booking["paymentStatus"] in ("credit", "paid_external", "waived"))
    ):
        raise fail.conflict("Attendance can’t change once it’s paid. Tap Don’t charge if needed.")
    effects = no_effects()
    payment_status = booking["paymentStatus"]
    claim_rows: ClaimColumns | None = await direct_claim_for(t, "bookings", booking["id"]) if booking["paymentStatus"] == "due" else None
    claim = sent_claim_of(claim_rows) if claim_rows else None
    kept_fee = 0 if waive_fee else pct(booking["priceCents"], session["noShowFeePct"])
    claim_back = max(0, claim["amountCents"] - kept_fee) if claim and outcome == "no_show" else 0
    paid_outside = claim is None and outcome == "no_show" and booking["paymentStatus"] == "paid_external"
    outside_back = max(0, booking["priceCents"] - kept_fee) if paid_outside else 0
    if claim and outcome == "no_show":
        payment_status = await _apply_claim_no_show(t, booking, effects, kept_fee)
    elif collection == "card_after" and (booking["paymentStatus"] == "due" or (outcome == "no_show" and booking["paymentStatus"] == "failed")):
        payment_status = await _charge_card_after(t, booking, session, effects, outcome, waive_fee)
    elif paid_outside:
        await t.query(charges_repo.SET_BALANCE_DUE, [booking["id"], kept_fee])
    elif outcome == "no_show" and direct and (booking["paymentStatus"] == "due" or booking["paymentStatus"] == "failed"):
        payment_status = await _apply_direct_no_show(t, booking, effects, kept_fee)
    elif outcome == "attended" and booking["status"] == "no_show" and direct and booking["paymentStatus"] in ("due", "waived"):
        payment_status = await _reopen_attended(t, booking, effects)
    elif outcome == "no_show":
        payment_status = await _settle_no_show(t, booking, session, effects, waive_fee)
    await t.query(repo.ATTEND_FINAL, [booking_id, outcome, payment_status])
    await reconcile_booking_claim(t, booking_id)
    if outcome == "no_show" and claim:
        await open_claim_check(
            t,
            {
                "providerId": booking["providerId"],
                "target": {"bookingId": booking["id"]},
                "claimCents": claim["amountCents"],
                "method": claim["method"],
                "claimedAt": claim["at"],
                "backCents": claim_back,
                "reason": "Didn’t show up, you keep the fee" if kept_fee > 0 else "Didn’t show up",
                "feeCents": kept_fee,
                "kind": "no_show",
            },
        )
        await _notify_claim_no_show(t, booking, session, claim, claim_back, kept_fee)
    elif paid_outside:
        await _notify_outside_no_show(t, booking, session, outside_back, kept_fee)
    elif outcome == "no_show":
        await _notify_plain_no_show(t, booking, session, waive_fee, collection, kept_fee)
    updated = await get_booking(t, booking_id)
    assert updated is not None
    return {"booking": updated, "effects": effects}


async def complete_sessions(db: Db) -> Effects:
    effects = no_effects()
    due = await db.query(repo.COMPLETE_SESSIONS)

    async def run(s: dict[str, Any]) -> None:
        async with tx() as t:
            session_effects = no_effects()
            await lock_session(t, s["id"])
            confirmed = await t.query(repo.COMPLETE_CONFIRMED, [s["id"]])
            for b in confirmed:
                add_effects(session_effects, (await mark_attendance(t, s["providerId"], b["id"], "attended"))["effects"])
            await t.query(repo.COMPLETE_EXPIRE, [s["id"]])
            await t.query(repo.COMPLETE_SESSION, [s["id"]])
            add_effects(effects, session_effects)

    await for_each_isolated(due, "sessions.complete_failed", lambda s: s["id"], run)
    return effects
