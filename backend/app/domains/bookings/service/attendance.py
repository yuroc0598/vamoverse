from __future__ import annotations

from typing import TYPE_CHECKING, Any, Literal

from app.core import clock, text
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.isolate import for_each_isolated
from app.domains.bookings.repo import attendance as repo
from app.domains.bookings.repo import charges as charges_repo
from app.domains.bookings.service.booking_rule import rule_from
from app.domains.bookings.service.confirm_texts import HOW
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
from app.domains.payments.service.direct import ask_back_text, claim_coach_text, sent_claim_of
from app.domains.payments.service.direct import claim_for as direct_claim_for
from app.domains.payments.service.refunds_due import paid_you_text
from app.domains.schedule.service.sessions import require_session
from app.domains.students.service.block_reviews import booking_settlement_held
from app.shared.fees import back_from_report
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
    if outcome == "no_show":
        kept = 0 if waive_fee else pct(booking["priceCents"], rule_from(booking, session)["noShowFeePct"])
        await t.query(charges_repo.SET_BALANCE_DUE, [booking["id"], kept if kept > 0 else None])
        return "due" if kept > 0 else "waived"
    amount = booking["priceCents"]
    if amount <= 0:
        return "waived"
    if await booking_settlement_held(t, booking["id"]):
        return "due"
    return await charge_later(t, booking, session, "booking", amount, effects)


async def _apply_unpaid_no_show(t: Db, booking: Booking, effects: Effects, kept_fee: int) -> str:
    checkouts = await cancel_pending_checkouts(t, booking["id"])
    effects["checkouts"] = [*effects.get("checkouts", []), *checkouts]
    open_fee = kept_fee - await _received_cents(t, booking["id"]) if kept_fee > 0 else 0
    if kept_fee > 0 and open_fee <= 0:
        await t.query(charges_repo.SET_BALANCE_DUE, [booking["id"], None])
        return "paid_external"
    await t.query(charges_repo.SET_BALANCE_DUE, [booking["id"], open_fee if open_fee > 0 and open_fee < booking["priceCents"] else None])
    return "due" if open_fee > 0 else "waived"


async def _payer_first(t: Db, booking: Booking) -> str:
    row = await maybe_one(t, repo.PAYER_NAME, [booking["bookedByUserId"]])
    return first_name(row["name"] if row else booking["playerName"])


def _refuse(message: str) -> Any:
    raise fail.conflict(message, {"reason": "money_returned"})


async def _void_or_refuse_card(t: Db, booking_id: str, payer: str) -> None:
    payments = await t.query(repo.BOOKING_PAYMENTS, [booking_id])
    gone_all = sum(p["refundedCents"] + p["feeRefundedCents"] for p in payments)
    if gone_all > 0:
        _refuse(f"{format_money(gone_all)} already went back to {payer}’s card.")
    stored = {s["paymentId"]: s for s in await t.query(repo.NO_SHOW_STORED, [booking_id]) if s["cents"] > 0 or s["feeCents"] > 0}
    if not stored and any(p["requestedCents"] > p["refundedCents"] or p["feeRequestedCents"] > p["feeRefundedCents"] for p in payments):
        way_back = sum(max(0, p["requestedCents"] - p["refundedCents"]) + max(0, p["feeRequestedCents"] - p["feeRefundedCents"]) for p in payments)
        _refuse(f"The {format_money(way_back)} is already on its way back to {payer}’s card, so this can’t be changed any more.")
    relevant = [p for p in payments if p["id"] in stored]
    for p in relevant:
        keep = stored[p["id"]]
        await t.query(repo.REFUND_INTENT_LOCK, [f"payment-refund:{p['intent'] or p['id']}"])
        again = await t.query(repo.BOOKING_PAYMENTS, [booking_id])
        regone = sum(r["refundedCents"] + r["feeRefundedCents"] for r in again)
        if regone > 0:
            _refuse(f"{format_money(regone)} already went back to {payer}’s card.")
        current = next((r for r in again if r["id"] == p["id"]), None)
        if current is None:
            continue
        void_cents = min(keep["cents"], max(0, current["requestedCents"] - current["refundedCents"]))
        void_fee = min(keep["feeCents"], max(0, current["feeRequestedCents"] - current["feeRefundedCents"]))
        if void_cents > 0 or void_fee > 0:
            await t.query(repo.VOID_REFUND_PARTIAL, [p["id"], void_cents, void_fee])
        await t.query(repo.NO_SHOW_CLEAR, [booking_id, p["id"]])


async def _void_or_refuse_outside(t: Db, booking_id: str) -> None:
    dues = [d for d in await t.query(repo.BOOKING_REFUNDS_DUE, [booking_id]) if d["reason"].startswith("Didn’t show up")]
    sent = sum(d["amountCents"] for d in dues if d["sentAt"] is not None)
    if sent > 0:
        _refuse(f"You already sent {format_money(sent)} back.")
    for d in dues:
        await t.query(repo.DELETE_REFUND_DUE, [d["id"]])


async def _void_or_refuse_claim_check(t: Db, booking_id: str, payer: str) -> None:
    check = await maybe_one(t, repo.CLAIM_CHECK_OPEN, [booking_id])
    if check is None or check["kind"] != "no_show":
        return
    if check["answeredAt"] is not None:
        _refuse(f"You already answered whether {payer}’s {format_money(check['claimCents'])} arrived, so this can’t be changed any more.")
    await t.query(repo.DELETE_CLAIM_CHECK, [check["id"]])


async def _void_or_refuse_fee_charge(t: Db, booking_id: str, payer: str) -> None:
    fees = await t.query(repo.FEE_PAYMENTS, [booking_id])
    captured = [f for f in fees if f["status"] in ("succeeded", "partially_refunded", "refunded")]
    if captured:
        total = sum(f["amount"] for f in captured)
        _refuse(f"The {format_money(total)} no-show fee was already charged to {payer}’s card, so this can’t be changed any more.")
    await t.query(repo.CANCEL_FEE_PAYMENTS, [booking_id])


async def _received_cents(t: Db, booking_id: str) -> int:
    outside = (await maybe_one(t, repo.RECEIVED_OUTSIDE, [booking_id])) or {"cents": 0}
    payments = await t.query(repo.BOOKING_PAYMENTS, [booking_id])
    card = sum(
        max(0, (p["amountCents"] or 0) - (p["refundedCents"] or 0))
        for p in payments
        if p["status"] in ("succeeded", "partially_refunded", "refunded") and p["purpose"] != "no_show_fee"
    )
    return (outside["cents"] or 0) + card


async def _undo_no_show(t: Db, booking: Booking, session: SessionView, effects: Effects) -> str:
    payer = await _payer_first(t, booking)
    check = await maybe_one(t, repo.CLAIM_CHECK_OPEN, [booking["id"]])
    was_reported = check is not None and check["kind"] == "no_show"
    status = booking["paymentStatus"]
    collection = collection_of(pay_method=booking["payMethod"], card_timing=booking["cardTiming"])
    if was_reported:
        assert check is not None
        await _void_or_refuse_claim_check(t, booking["id"], payer)
        await _void_or_refuse_outside(t, booking["id"])
        await t.query(repo.RESTORE_REPORTED, [booking["id"], check["method"], check["claimedAt"], check["claimCents"]])
        restored = "due"
    elif status == "paid_external":
        await _void_or_refuse_outside(t, booking["id"])
        await _void_or_refuse_fee_charge(t, booking["id"], payer)
        left = booking["priceCents"] - await _received_cents(t, booking["id"])
        if left <= 0:
            await t.query(repo.CLEAR_BALANCE_ONLY, [booking["id"]])
            restored = "paid_external"
        else:
            await t.query(repo.RESTORE_PARTIAL_DUE, [booking["id"], left])
            restored = "due"
    elif status == "credit":
        await _void_or_refuse_card(t, booking["id"], payer)
        restored = "credit"
    elif status == "refunded" and booking["packagePurchaseId"]:
        _refuse(f"The lesson already went back to {payer}.")
    elif collection == "card_after" and status in ("due", "waived", "failed"):
        await _void_or_refuse_fee_charge(t, booking["id"], payer)
        await t.query(repo.CLEAR_BALANCE_ONLY, [booking["id"]])
        restored = await _charge_card_after(t, booking, session, effects, "attended", False)
    elif collection == "card_now" or status in ("paid", "refunded", "disputed", "none"):
        await _void_or_refuse_fee_charge(t, booking["id"], payer)
        await _void_or_refuse_card(t, booking["id"], payer)
        payments = await t.query(repo.BOOKING_PAYMENTS, [booking["id"]])
        if not payments and status == "due":
            await t.query(repo.CLEAR_BALANCE_ONLY, [booking["id"]])
        restored = {"refunded": "paid", "none": "due", "failed": "failed", "disputed": "disputed"}.get(status, "paid") if payments else status
    else:
        await t.query(repo.RESTORE_DUE, [booking["id"]])
        restored = "due"
    await t.query(repo.ATTEND_REOPEN_DELETE, [f"booking.no_show:{booking['id']}:%"])
    await t.query(repo.DELETE_UNREAD_REFUND_NOTICE, [booking["id"]])
    return restored


async def _settle_no_show(t: Db, booking: Booking, session: SessionView, effects: Effects, waive_fee: bool) -> str:
    keep = 0 if waive_fee else rule_from(booking, session)["noShowFeePct"]
    before = {p["id"]: p for p in await t.query(repo.BOOKING_PAYMENTS, [booking["id"]])}
    settled = await settle_end(
        t,
        booking,
        session,
        {"refundCents": booking["priceCents"] - pct(booking["priceCents"], keep), "returnCredit": keep == 0, "feeCents": pct(booking["priceCents"], keep)},
        "no_show_fee",
        False,
    )
    after = await t.query(repo.BOOKING_PAYMENTS, [booking["id"]])
    for p in after:
        old = before.get(p["id"])
        if old is None:
            continue
        delta = p["requestedCents"] - old["requestedCents"]
        fee_delta = p["feeRequestedCents"] - old["feeRequestedCents"]
        if delta > 0 or fee_delta > 0:
            await t.query(repo.NO_SHOW_TRACK, [booking["id"], p["id"], max(0, delta), max(0, fee_delta)])
    add_effects(effects, settled["effects"])
    return booking["paymentStatus"] if settled["paymentStatus"] == "none" else settled["paymentStatus"]


async def _notify_claim_no_show(t: Db, booking: Booking, session: SessionView, claim: SentClaim, claim_back: int, kept_fee: int) -> None:
    coach = first_name(session["providerName"])
    sent = claim["amountCents"]
    how = HOW.get(claim["method"], "in cash")
    if kept_fee == 0:
        fee_line = "No fee this time."
        tail = f"If {coach} got the {format_money(sent)}, it comes back {how}."
    elif claim_back <= 0:
        fee_line = f"No-show fee: {format_money(kept_fee)}."
        tail = f"{coach} will check that your {format_money(sent)} arrived."
    else:
        fee_line = f"No-show fee: {format_money(kept_fee)}."
        tail = f"If {coach} got the {format_money(sent)}, {format_money(claim_back)} comes back {how}."
    await notify_booker(
        t,
        dict(booking),
        "booking.no_show",
        missed_title(booking, session),
        f"{when(session)}. {fee_line} {tail}",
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


async def _notify_plain_no_show(t: Db, booking: Booking, session: SessionView, waive_fee: bool, kept_fee: int, received: int) -> None:
    fee_cents = pct(booking["priceCents"], rule_from(booking, session)["noShowFeePct"])
    if booking["payMethod"] == "cash":
        how = " in cash"
    elif booking["payMethod"] and booking["payMethod"] != "card":
        how = f" by {PAY_METHOD_LABELS[booking['payMethod']]}"
    else:
        how = ""
    fee = 0 if waive_fee else fee_cents
    back = max(0, booking["priceCents"] - fee)
    if booking["paymentStatus"] == "paid":
        pending = await maybe_one(t, repo.CARD_BACK_PENDING, [booking["id"]])
        fee_back = pending["fee"] if pending else 0
        if back and back == booking["priceCents"] and fee_back > 0:
            card_back = f"{format_money(back + fee_back)} goes back to your card ({format_money(back)} + {format_money(fee_back)} card fee)."
        else:
            card_back = text.fill(NO_SHOW_COPY["noticeCardBack"], amount=format_money(back)) if back else NO_SHOW_COPY["noticeNothingMore"]
        fee_line = f"{text.fill(NO_SHOW_COPY['noticeCovered'], fee=format_money(fee))} {card_back}" if fee else f"{NO_SHOW_COPY['noticeNone']} {card_back}"
    elif booking["paymentStatus"] == "credit":
        if fee:
            fee_line = "The prepaid lesson is used."
        else:
            left = await maybe_one(t, repo.PACKAGE_LEFT, [booking["packagePurchaseId"]]) if booking["packagePurchaseId"] else None
            if left is None:
                fee_line = f"{NO_SHOW_COPY['noticeNone']} {NO_SHOW_COPY['noticePackageBack']}"
            else:
                fee_line = f"{NO_SHOW_COPY['noticeNone']} The prepaid lesson is back · {left['left']} left."
    elif not fee:
        fee_line = NO_SHOW_COPY["noticeNone"]
    elif received >= fee:
        fee_line = text.fill(NO_SHOW_COPY["noticeCovered"], fee=format_money(fee))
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
    effects = no_effects()
    payment_status = booking["paymentStatus"]
    if booking["status"] != "confirmed" and booking["status"] != outcome and outcome == "attended":
        payment_status = await _undo_no_show(t, booking, session, effects)
        await t.query(repo.ATTEND_FINAL, [booking_id, outcome, payment_status])
        await reconcile_booking_claim(t, booking_id)
        updated = await get_booking(t, booking_id)
        assert updated is not None
        return {"booking": updated, "effects": effects}
    claim_rows: ClaimColumns | None = await direct_claim_for(t, "bookings", booking["id"]) if booking["paymentStatus"] == "due" else None
    claim = sent_claim_of(claim_rows) if claim_rows else None
    kept_fee = 0 if waive_fee else pct(booking["priceCents"], rule_from(booking, session)["noShowFeePct"])
    received = await _received_cents(t, booking["id"]) if outcome == "no_show" and (claim or direct) else 0
    claim_back = back_from_report(claim["amountCents"], kept_fee, received) if claim and outcome == "no_show" else 0
    paid_outside = claim is None and outcome == "no_show" and booking["paymentStatus"] == "paid_external"
    outside_back = max(0, booking["priceCents"] - kept_fee) if paid_outside else 0
    if claim and outcome == "no_show":
        payment_status = await _apply_claim_no_show(t, booking, effects, kept_fee)
    elif collection == "card_after" and (booking["paymentStatus"] == "due" or (outcome == "no_show" and booking["paymentStatus"] == "failed")):
        payment_status = await _charge_card_after(t, booking, session, effects, outcome, waive_fee)
    elif paid_outside:
        await t.query(charges_repo.SET_BALANCE_DUE, [booking["id"], kept_fee])
    elif outcome == "no_show" and (direct or booking["payMethod"] == "card") and (booking["paymentStatus"] == "due" or booking["paymentStatus"] == "failed"):
        payment_status = await _apply_unpaid_no_show(t, booking, effects, kept_fee)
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
        await _notify_plain_no_show(t, booking, session, waive_fee, kept_fee, received)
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
