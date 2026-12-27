from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.text import fill
from app.domains.bookings.service.booking_rule import rule_from
from app.domains.bookings.service.cancel_words import cancelled_refund_body
from app.domains.bookings.service.owed import cash_when, due_after_failure, pay_deadline
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.pay_methods import collection_of
from app.shared.time import format_date_time
from app.shared.wording import BOOKING_COPY, HOLD_COPY, TO_PAY_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking, BookingHeadline, CancelBack, HeadlineAsk, OrCard
    from app.domains.schedule.types import SessionView

NEUTRAL_BOOKED = "You’re booked"


def _good(title: str, body: str | None = None) -> BookingHeadline:
    return {"tone": "good", "title": title, "body": body}


def _wait(title: str, body: str | None = None) -> BookingHeadline:
    return {"tone": "wait", "title": title, "body": body}


def _bad(title: str, body: str | None = None) -> BookingHeadline:
    return {"tone": "bad", "title": title, "body": body}


def _cents(booking: Booking, key: str) -> float | int:
    row = dict(booking)
    if key not in row:
        return float("nan")
    value = row[key]
    if value is None:
        return 0
    if isinstance(value, bool):
        return int(value)
    return value if isinstance(value, (int, float)) else float("nan")


def _window(booking: Booking, session: SessionView) -> float:
    return rule_from(booking, session)["cancelWindowHours"]


def _due_line(booking: Booking, session: SessionView, failed_at: datetime | None) -> str | None:
    if not session.get("startsAt"):
        return None
    deadline = due_after_failure(pay_deadline(session, _window(booking, session), booking["payMethod"], booking["cardTiming"]), failed_at)
    day = format_date_time(deadline, session["timezone"], {"hour": None, "minute": None})
    template = BOOKING_COPY["payByDay"] if clock.ms(deadline) > clock.ms(clock.business_now()) else BOOKING_COPY["wasDueDay"]
    return fill(template, when=day)


def _declined(
    booking: Booking,
    session: SessionView,
    card_due_cents: int | None,
    or_card: OrCard | None,
    failed_at: datetime | None,
) -> BookingHeadline:
    to_pay = format_money(int(card_due_cents if card_due_cents is not None else _cents(booking, "priceCents") + _cents(booking, "processingFeeCents")))
    if or_card:
        how = or_card["how"]
        head = f"{how[0].upper()}{how[1:]}." if how else "."
        return _bad(
            fill(BOOKING_COPY["declinedTitle"], amount=format_money(or_card["plainCents"])),
            " ".join([p for p in [head, _due_line(booking, session, failed_at)] if p]),
        )
    return _bad(
        fill(BOOKING_COPY["declinedTitle"], amount=to_pay),
        " ".join(
            [
                p
                for p in [
                    fill(BOOKING_COPY["declinedBody"], amount=to_pay, coach=first_name(session["providerName"]) or session["providerName"]),
                    _due_line(booking, session, failed_at),
                ]
                if p
            ]
        ),
    )


def _claim_pending(session: SessionView, claim_text: str) -> BookingHeadline:
    return _wait(
        fill(BOOKING_COPY["claimPendingTitle"], coach=first_name(session["providerName"]) or session["providerName"]),
        claim_text,
    )


def _confirmed_headline(
    booking: Booking,
    session: SessionView,
    claim_text: str | None,
    owes_direct: bool,
    card_due_cents: int | None,
    or_card: OrCard | None,
    failed_at: datetime | None,
    owed_cents: int | None,
) -> BookingHeadline:
    if (booking["paymentStatus"] == "failed" or owes_direct) and claim_text:
        return _claim_pending(session, claim_text)
    if booking["paymentStatus"] == "failed":
        return _declined(booking, session, card_due_cents, or_card, failed_at)
    if owes_direct:
        deadline = pay_deadline(session, _window(booking, session), booking["payMethod"], booking["cardTiming"])
        if clock.ms(deadline) > clock.ms(clock.business_now()):
            by = format_date_time(deadline, session["timezone"])
            if booking["payMethod"] == "cash":
                cash_amount = format_money(int(owed_cents if owed_cents is not None else _cents(booking, "priceCents")))
                cash_due = fill(TO_PAY_COPY["bringCash"], amount=cash_amount)
                body = f"{fill(cash_due, when=cash_when(session['startsAt'], session['timezone']))}."
            else:
                body = fill(BOOKING_COPY["payByBody"], when=by)
            return _wait(
                fill(BOOKING_COPY["payByTitle"], coach=session["providerName"], when=by),
                body,
            )
        return _wait(f"You’re booked · pay {session['providerName']}")
    if booking["paymentStatus"] == "due" and collection_of(pay_method=booking["payMethod"], card_timing=booking["cardTiming"]) == "card_after":
        return _good("Booked; you’ll be charged afterwards")
    return _good(NEUTRAL_BOOKED)


def _attended_headline(
    booking: Booking,
    session: SessionView,
    claim_text: str | None,
    owes_direct: bool,
    card_due_cents: int | None,
    or_card: OrCard | None,
    failed_at: datetime | None,
) -> BookingHeadline:
    if (booking["paymentStatus"] == "failed" or owes_direct) and claim_text:
        return _claim_pending(session, claim_text)
    if owes_direct:
        return _wait(f"Done · pay {session['providerName']}")
    if booking["paymentStatus"] == "failed":
        return _declined(booking, session, card_due_cents, or_card, failed_at)
    return _good("Done")


def _saves_card(booking: Booking) -> bool:
    return collection_of(pay_method=booking["payMethod"], card_timing=booking["cardTiming"]) != "card_now"


def booking_headline(booking: Booking, session: SessionView, ask: HeadlineAsk) -> BookingHeadline:
    def until(d: datetime | str | None) -> str:
        return format_date_time(d, session["timezone"]) if d else "soon"

    owes_direct = booking["paymentStatus"] == "due" and collection_of(pay_method=booking["payMethod"], card_timing=booking["cardTiming"]) == "direct"
    status = booking["status"]
    if status == "confirmed":
        return _confirmed_headline(booking, session, ask.claim_text, owes_direct, ask.card_due_cents, ask.or_card, ask.failed_at, ask.owed_cents)
    if status == "attended":
        return _attended_headline(booking, session, ask.claim_text, owes_direct, ask.card_due_cents, ask.or_card, ask.failed_at)
    if status == "held":
        if not (_saves_card(booking) if ask.saves_card is None else ask.saves_card):
            return _wait("Finish paying to confirm", f"Your spot is held until {until(booking.get('holdExpiresAt'))}.")
        return _wait("Save a card to confirm", f"Your spot is held until {until(booking.get('holdExpiresAt'))}.")
    if status == "offered":
        return _wait("A spot opened for you", f"Take it by {until(booking.get('offerExpiresAt'))}.")
    if status == "invited":
        if ask.player_is_booker is False:
            bits = text.split_words(text.trim(booking["playerName"]))
            who = bits[0] if bits else ""
        else:
            who = "you"
        return _wait(
            f"{session['providerName']} added {who}",
            f"{fill(BOOKING_COPY['confirmBy'], when=until(booking.get('offerExpiresAt')))}.",
        )
    if status == "requested":
        return _wait("Waiting for the coach to confirm", ask.request_text if ask.request_text is not None else "We’ll text and email you as soon as they do.")
    if status == "waitlisted":
        return _wait(
            "You’re on the waitlist",
            ask.wait_text if ask.wait_text is not None else "If a spot opens we’ll let you know right away. Nothing is charged until then.",
        )
    if status == "no_show":
        return _bad("Marked as a no-show")
    if status == "declined":
        return _bad("Not booked", "Check the coach’s page for other times.")
    if status == "expired":
        return _bad(
            HOLD_COPY["notHeld"] if booking.get("waitlistedAt") is None else "This hold expired",
            "The spot was taken; you were refunded in full." if booking["paymentStatus"] == "refunded" else "Book again any time.",
        )
    return _cancelled_headline(booking, session, ask.cancel_back)


def _cancelled_headline(booking: Booking, session: SessionView, back: CancelBack | None) -> BookingHeadline:
    if back is None:
        return _bad("Cancelled", "Refunded." if booking["paymentStatus"] == "refunded" else None)
    late = booking["status"] == "late_cancelled"
    prepaid = booking.get("packagePurchaseId") is not None
    body = cancelled_refund_body(
        late=late,
        coach_name=session["providerName"],
        back=back,
        prepaid=prepaid,
        prepaid_back=booking["paymentStatus"] == "refunded",
    )
    return _bad("Cancelled", body)
