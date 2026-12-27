from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal

from app.core import clock, numbers, text
from app.core.db import Db, maybe_one
from app.domains.bookings.repo import terms as repo
from app.domains.bookings.service.booking_rule import rule_from
from app.domains.bookings.service.records import as_dt, pct
from app.domains.payments.service.direct import claim_preview_text, sends_back_text
from app.domains.payments.service.refunds_due import add_refund_due
from app.shared.fees import processing_fee_cents
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.pay_methods import direct_method_or_cash
from app.shared.time_base import parse, zone_info
from app.shared.time_display import SHORT_MONTHS, SHORT_WEEKDAYS
from app.shared.wording import BOOKING_COPY, CANCEL_RULE_COPY, NO_SHOW_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking, BookingCard, CancellationTerms
    from app.domains.payments.types import SentClaim
    from app.domains.schedule.types import SessionView


def missed_title(booking: Booking, session: SessionView) -> str:
    return text.fill(NO_SHOW_COPY["noticeTitle"], first=first_name(booking["playerName"]), title=session["title"])


def card_fee_text(cents: int) -> str:
    return f"{format_money(cents)} (+ {format_money(processing_fee_cents(cents))} card fee)"


async def booking_card(t: Db, booking_id: str) -> BookingCard:
    row = await maybe_one(t, repo.BOOKING_CARD, [booking_id])
    if row is None:
        return {"cardCents": 0, "cardFeeCents": 0}
    return row


async def booking_card_cents(t: Db, booking_id: str) -> int:
    return (await booking_card(t, booking_id))["cardCents"]


async def refunded_so_far(t: Db, booking_id: str) -> int:
    row = await maybe_one(t, repo.REFUNDED_SO_FAR, [booking_id])
    return row["n"] if row else 0


def _rule_when(deadline: datetime, time_zone: str, now_ms: int) -> str:
    zoned = parse(deadline).astimezone(zone_info(time_zone))
    hour = zoned.hour % 12 or 12
    meridiem = "AM" if zoned.hour < 12 else "PM"
    clock_text = f"{hour} {meridiem}" if zoned.minute == 0 else f"{hour}:{zoned.minute:02d} {meridiem}"
    weekday = SHORT_WEEKDAYS[(zoned.weekday() + 1) % 7]
    if clock.ms(deadline) - now_ms < 6 * 24 * 3_600_000:
        return f"{weekday} {clock_text}"
    return f"{weekday}, {SHORT_MONTHS[zoned.month - 1]} {zoned.day} at {clock_text}"


def _cancel_rule(booking: Booking, session: SessionView, by_provider: bool, waive_fee: bool | None, now: int) -> str:
    coach = first_name(session["providerName"])
    if by_provider:
        if booking["status"] == "confirmed" and booking["paymentStatus"] in ("paid", "paid_external", "credit"):
            return CANCEL_RULE_COPY["coachFull"]
        return CANCEL_RULE_COPY["free"]
    if booking.get("movedByCoach") and not by_provider:
        return text.fill(BOOKING_COPY["movedFree"], coach=coach)
    if booking["status"] == "requested" or booking["status"] == "waitlisted":
        return CANCEL_RULE_COPY["withdrawFree"]
    if booking["status"] != "confirmed":
        return CANCEL_RULE_COPY["free"]
    rule = rule_from(booking, session)
    deadline = clock.from_ms(clock.ms(as_dt(session["startsAt"])) - int(rule["cancelWindowHours"] * 3_600_000))
    if clock.ms(deadline) > now:
        return text.fill(CANCEL_RULE_COPY["freeUntil"], when=_rule_when(deadline, session["timezone"], now))
    hours = f"{numbers.to_text(rule['cancelWindowHours'])} {'hour' if rule['cancelWindowHours'] == 1 else 'hours'}"
    if booking["paymentStatus"] == "credit" and rule["lateCancelFeePct"] > 0:
        key = "packageHitting" if session.get("kind") == "hitting" else "package"
        return text.fill(CANCEL_RULE_COPY[key], hours=hours)
    fee = 0 if waive_fee else pct(booking["priceCents"], rule["lateCancelFeePct"])
    if fee > 0:
        rule = text.fill(CANCEL_RULE_COPY["charges"], amount=format_money(fee), hours=hours, coach=coach)
    else:
        rule = text.fill(CANCEL_RULE_COPY["noCharge"], hours=hours, coach=coach)
    return f"{rule}{_back_sentence(booking, fee, coach)}"


def _back_sentence(booking: Booking, fee: int, coach: str) -> str:
    if booking["paymentStatus"] == "paid":
        fee_share = booking.get("feeShareCents")
        card_fee = fee_share if fee_share is not None else processing_fee_cents(booking["priceCents"])
        back = booking["priceCents"] - fee
        paid = format_money(booking["priceCents"] + card_fee)
        if back <= 0:
            return f" {text.fill(CANCEL_RULE_COPY['nothingBack'], paid=paid)}"
        if back >= booking["priceCents"]:
            return f" {text.fill(CANCEL_RULE_COPY['allBack'], back=paid)}"
        if card_fee:
            kept = text.fill(CANCEL_RULE_COPY["cardBackFeeKept"], back=format_money(back))
            return f" {text.fill(kept, paid=paid, fee=format_money(card_fee))}"
        base = text.fill(CANCEL_RULE_COPY["cardBack"], back=format_money(back))
        with_paid = text.fill(base, paid=paid)
        return f" {text.fill(with_paid, fee=format_money(card_fee))}"
    if booking["paymentStatus"] == "paid_external":
        back = booking["priceCents"] - fee
        if back > 0:
            sends = text.fill(CANCEL_RULE_COPY["sendsBack"], back=format_money(back))
            sends = text.fill(sends, coach=coach, paid=format_money(booking["priceCents"]))
            return f" {sends}"
        return f" {text.fill(CANCEL_RULE_COPY['nothingBack'], coach=coach, paid=format_money(booking['priceCents']))}"
    return ""


def _external_card_terms(
    base: dict[str, Any], booking: Booking, session: SessionView, back: int, fee: int, fee_pct: int, card_cents: int, card_fee_cents: int | None
) -> dict[str, Any]:
    if back <= 0:
        return {**base, "refundCents": 0, "returnCredit": False, "feeCents": 0, "outsideBackCents": back, "summary": "Late cancellation: no refund."}
    if card_cents <= 0:
        sends = sends_back_text(session["providerName"], back, booking["payMethod"])
        if fee:
            return {
                **base,
                "refundCents": 0,
                "returnCredit": False,
                "feeCents": 0,
                "outsideBackCents": back,
                "summary": f"Late cancellation ({fee_pct}% fee): {sends}",
            }
        return {**base, "refundCents": 0, "returnCredit": False, "feeCents": 0, "outsideBackCents": back, "summary": sends}
    card_part = min(back, card_cents)
    outside = back - card_part
    kept_fee = f" The {format_money(card_fee_cents or 0)} card fee isn’t given back." if (card_fee_cents or 0) and fee else ""
    card_summary = (
        f"Full refund: {format_money(card_part + (card_fee_cents or 0))} back to your card."
        if not fee
        else f"Late cancellation: {format_money(card_part)} back to your card ({fee_pct}% fee).{kept_fee}"
    )
    if outside <= 0:
        return {**base, "refundCents": card_part, "returnCredit": False, "feeCents": 0, "outsideBackCents": 0, "summary": card_summary}
    sends = sends_back_text(session["providerName"], outside, booking["payMethod"])
    return {
        **base,
        "refundCents": card_part,
        "returnCredit": False,
        "feeCents": 0,
        "outsideBackCents": outside,
        "summary": f"{card_summary} {sends}",
    }


def _base_cancellation_terms(
    booking: Booking,
    session: SessionView,
    by_provider: bool,
    waive_fee: bool | None,
    card_fee_cents: int | None,
    now: int,
    card_cents: int = 0,
) -> dict[str, Any]:
    rule = rule_from(booking, session)
    late = (
        not by_provider
        and not booking.get("movedByCoach")
        and booking["status"] == "confirmed"
        and clock.ms(as_dt(session["startsAt"])) - now < rule["cancelWindowHours"] * 3_600_000
        and rule["lateCancelFeePct"] > 0
    )
    fee_pct = rule["lateCancelFeePct"] if late and not waive_fee else 0
    fee = pct(booking["priceCents"], fee_pct)
    base: dict[str, Any] = {"late": late, "newStatus": "late_cancelled" if late else "cancelled", "outsideBackCents": 0, "claimBackCents": 0}
    if booking["paymentStatus"] == "paid":
        if card_fee_cents is not None:
            card_fee = card_fee_cents
        else:
            fee_share = booking.get("feeShareCents")
            card_fee = fee_share if fee_share is not None else processing_fee_cents(booking["priceCents"])
        if by_provider:
            return {
                **base,
                "refundCents": booking["priceCents"],
                "returnCredit": False,
                "feeCents": 0,
                "summary": f"Full refund of {format_money(booking['priceCents'] + card_fee)}.",
            }
        kept_fee = f" The {format_money(card_fee)} card fee isn’t given back." if card_fee else ""
        if fee:
            return {
                **base,
                "refundCents": booking["priceCents"] - fee,
                "returnCredit": False,
                "feeCents": 0,
                "summary": f"Late cancellation: {format_money(booking['priceCents'] - fee)} back ({fee_pct}% fee).{kept_fee}",
            }
        return {
            **base,
            "refundCents": booking["priceCents"] - fee,
            "returnCredit": False,
            "feeCents": 0,
            "summary": f"Full refund: {format_money(booking['priceCents'] + card_fee)} back to your card.",
        }
    if booking["paymentStatus"] == "credit":
        if fee_pct:
            return {**base, "refundCents": 0, "returnCredit": False, "feeCents": 0, "summary": "Late cancel: this uses one from your package."}
        return {**base, "refundCents": 0, "returnCredit": True, "feeCents": 0, "summary": "It goes back on your package."}
    if booking["paymentStatus"] == "due" or booking["paymentStatus"] == "charging" or booking["paymentStatus"] == "failed":
        if fee:
            return {**base, "refundCents": 0, "returnCredit": False, "feeCents": fee, "summary": f"You still owe {format_money(fee)}."}
        return {**base, "refundCents": 0, "returnCredit": False, "feeCents": 0, "summary": CANCEL_RULE_COPY["nothingDue"]}
    if booking["paymentStatus"] == "paid_external":
        return _external_card_terms(base, booking, session, booking["priceCents"] - fee, fee, fee_pct, card_cents, card_fee_cents)
    return {**base, "refundCents": 0, "returnCredit": False, "feeCents": 0, "summary": CANCEL_RULE_COPY["nothingDue"]}


def cancellation_terms(
    booking: Booking,
    session: SessionView,
    now: int | None = None,
    *,
    by_provider: bool,
    waive_fee: bool | None = None,
    claim: SentClaim | None = None,
    card_fee_cents: int | None = None,
    card_cents: int = 0,
) -> CancellationTerms:
    if now is None:
        now = clock.ms(clock.business_now())
    base = _base_cancellation_terms(booking, session, by_provider, waive_fee, card_fee_cents, now, card_cents)
    rule = _cancel_rule(booking, session, by_provider, waive_fee, now)
    terms: CancellationTerms = {
        "late": base["late"],
        "started": clock.ms(as_dt(session["startsAt"])) <= now,
        "rule": rule,
        "newStatus": base["newStatus"],
        "refundCents": base["refundCents"],
        "returnCredit": base["returnCredit"],
        "feeCents": base["feeCents"],
        "outsideBackCents": base["outsideBackCents"],
        "claimBackCents": base["claimBackCents"],
        "summary": base["summary"],
    }
    why = f"{text.fill(BOOKING_COPY['movedFree'], coach=first_name(session['providerName']))} " if booking.get("movedByCoach") and not by_provider else ""
    if booking["status"] == "requested" or booking["status"] == "waitlisted":
        return {**terms, "summary": CANCEL_RULE_COPY["withdrawFree"]}
    if not claim:
        return {**terms, "summary": f"{why}{base['summary']}"}
    keep_pct = rule_from(booking, session)["lateCancelFeePct"] if base["late"] and not waive_fee else 0
    back = claim["amountCents"] - pct(claim["amountCents"], keep_pct)
    return {**terms, "claimBackCents": back, "summary": f"{why}{claim_preview_text(session['providerName'], claim, back)}"}


async def owes_back(t: Db, booking: Booking, claim: SentClaim | None, cents: int, reason: str) -> None:
    if claim is not None:
        method = direct_method_or_cash(claim["method"])
    elif booking["payMethod"] == "venmo" or booking["payMethod"] == "zelle":
        method = booking["payMethod"]
    else:
        method = "cash"
    await add_refund_due(
        t,
        provider_id=booking["providerId"],
        target={"bookingId": booking["id"]},
        cents=cents,
        method=method,
        reason=reason,
        from_claim=bool(claim),
        claim=dict(claim) if claim else None,
    )


def cancel_rule_for(session: SessionView, price_cents: int) -> dict:
    window = session["cancelWindowHours"] if session["cancelWindowHours"] is not None else 0
    fee_pct = session.get("lateCancelFeePct") or 0
    if window <= 0 or fee_pct <= 0:
        cancel_state: Literal["free_until", "too_late", "no_fee"] = "no_fee"
        free_until = session["startsAt"]
    elif clock.ms(as_dt(session["startsAt"])) - window * 3_600_000 <= clock.ms(clock.business_now()):
        cancel_state = "too_late"
        free_until = clock.from_ms(clock.ms(as_dt(session["startsAt"])) - window * 3_600_000)
    else:
        cancel_state = "free_until"
        free_until = clock.from_ms(clock.ms(as_dt(session["startsAt"])) - window * 3_600_000)
    return {
        "freeCancelUntil": free_until,
        "lateCancelCents": pct(price_cents, fee_pct),
        "cancelState": cancel_state,
        "cancelWindowHours": int(window),
    }
