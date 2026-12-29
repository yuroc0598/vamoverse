from __future__ import annotations

import asyncio
from datetime import datetime
from typing import TYPE_CHECKING

from app.core import clock, numbers, text
from app.core.db import Db, maybe_one
from app.core.text import fill
from app.domains.bookings.repo import queries as repo
from app.domains.bookings.service import headline as headline_svc
from app.domains.bookings.service import invite_texts as invite_svc
from app.domains.bookings.service import moves as moves_svc
from app.domains.bookings.service import owed as owed_svc
from app.domains.bookings.service import records, terms
from app.domains.bookings.service.allocation import offer_expiry
from app.domains.bookings.service.booking_rule import rule_from
from app.domains.bookings.types import CancelBack, HeadlineAsk
from app.domains.payments.service import direct as pay_direct
from app.domains.payments.service import orders as pay_orders_svc
from app.domains.payments.service import refunds_due as refunds_svc
from app.domains.schedule.service import sessions as sched_sessions
from app.shared import fees, format, time
from app.shared.due_day import due_day
from app.shared.wording import (
    BOOKING_COPY,
    MOVE_COPY,
    OFFERING_NOUNS,
    PAY_METHOD_LABELS,
    TO_PAY_COPY,
)

if TYPE_CHECKING:
    from app.domains.bookings.types import (
        Booking,
        BookingBalance,
        BookingHeadline,
        CancellationTerms,
        ChangeState,
        ClaimTexts,
        MoveAsk,
        OrCard,
        OrderOwed,
        OwedBooking,
        PaidSums,
        PaymentReview,
        RefundSums,
        RescheduledInfo,
        SeriesBooked,
        SeriesCancels,
        SeriesTexts,
    )
    from app.domains.payments.types import ClaimColumns, OrderSummary, RefundViews
    from app.domains.schedule.types import SessionView
    from app.shared.fees import FeeBooking


async def order_owed(db: Db, booking: Booking) -> OrderOwed | None:
    if not booking.get("orderId"):
        return None
    owing = []
    for s in await db.query(repo.ORDER_SIBLINGS, [booking.get("orderId")]):
        owed = await owed_svc.get_owed(db, s["id"], clock.business_now())
        if owed and not owed.get("sentAt"):
            owing.append({"id": s["id"], "cents": owed.get("amountCents", 0), "name": s.get("playerName", ""), "startsAt": owed.get("startsAt")})
    if len(owing) > 1:
        names = list(dict.fromkeys(o["name"] for o in owing))
        return {
            "cents": sum(o["cents"] for o in owing),
            "players": pay_orders_svc.players_text(names),
            "ids": [o["id"] for o in owing],
            "names": names,
            "dates": sorted({o["startsAt"] for o in owing}),
        }
    return None


def chosen_price_text(b: Booking, method: str | None) -> str | None:
    if b.get("status") != "invited" and (b.get("priceCents") or 0) > 0 and (method or b.get("paymentStatus") == "credit"):
        label = BOOKING_COPY["packagePaid"] if b.get("paymentStatus") == "credit" else PAY_METHOD_LABELS[str(method)]
        return f"{format.format_money(b.get('priceCents', 0))} · {label}"
    return None


async def rescheduled_for(db: Db, booking: Booking, timezone: str) -> RescheduledInfo:
    moved = await maybe_one(db, repo.MOVED_FROM, [booking.get("id")])
    if not moved or not moved.get("from") or booking.get("movedByCoach") or moved.get("answeredAt"):
        return {"rescheduledFrom": None, "rescheduledBy": None}
    return {
        "rescheduledFrom": time.format_date_time(moved["from"], timezone),
        "rescheduledBy": "family",
    }


async def review_for(db: Db, booking_id: str) -> PaymentReview | None:
    rows = await db.query(repo.PAYMENT_REVIEW, [booking_id])
    return rows[0] if rows else None


async def change_for(db: Db, booking_id: str) -> ChangeState:
    row = await maybe_one(db, repo.CHANGE_STATE, [booking_id])
    if not row or not row.get("movedAt"):
        return {"rev": None, "state": "none"}
    return {
        "rev": clock.iso(row["movedAt"]),
        "state": "accepted" if row.get("answeredAt") else "pending",
    }


async def move_ask_for(db: Db, booking: Booking, session: SessionView, access: str) -> MoveAsk | None:
    if access == "provider" or booking.get("status") not in ("confirmed", "invited") or clock.ms(session["startsAt"]) <= clock.ms(clock.business_now()):
        return None
    moved = await maybe_one(db, repo.MOVE_PROMPT, [booking.get("id")])
    if not moved:
        return None
    at = clock.ms(moved["at"])
    court = bool(moved.get("courtAt") and clock.ms(moved["courtAt"]) == at)
    time_changed = bool(moved.get("timeAt") and clock.ms(moved["timeAt"]) == at)
    location = session.get("locationName")
    place = location if location is not None else "a new court"
    whose = await records.whose_booking(db, booking)
    if court and time_changed and moved.get("from"):
        text = moves_svc.move_ask_text(
            session.get("providerName", ""), whose, session.get("title", ""), moved["from"], session["startsAt"], session.get("timezone", ""), place
        )
    elif court:
        text = moves_svc.court_ask_text(session.get("providerName", ""), whose, session.get("title", ""), place)
    elif moved.get("from"):
        text = moves_svc.move_ask_text(
            session.get("providerName", ""),
            whose,
            session.get("title", ""),
            moved["from"],
            session["startsAt"],
            session.get("timezone", ""),
        )
    else:
        text = moves_svc.court_ask_text(session.get("providerName", ""), whose, session.get("title", ""), place)
    return {"text": text, "okLabel": MOVE_COPY["okLabel"], "cantLabel": MOVE_COPY["cantLabel"]}


async def share_text_for(db: Db, booking: Booking, session: SessionView) -> str | None:
    if session.get("kind") != "semi_private" or booking.get("status") not in ("confirmed", "held", "attended"):
        return None
    rows = await db.query(repo.SHARED_SESSION_COUNT, [booking.get("sessionId"), booking.get("bookedByUserId")])
    n = rows[0]["n"] if rows else 0
    if not n:
        return None
    return fill(BOOKING_COPY["sharedOne"] if n == 1 else BOOKING_COPY["sharedMany"], n=str(n))


def _request_text_for(booking: Booking, session: SessionView) -> str:
    coach = (text.split_words(text.trim(session.get("providerName", ""))) or [session.get("providerName", "")])[0]
    head = fill(BOOKING_COPY["requestSoon"], coach=coach)
    if (booking.get("priceCents") or 0) <= 0:
        return head
    if not booking.get("payMethod") or booking.get("payMethod") == "card":
        amount = format.format_money(booking.get("priceCents", 0) + fees.processing_fee_cents(booking.get("priceCents", 0)))
        card_text = fill(BOOKING_COPY["requestCard"], coach=coach, amount=amount)
        return f"{head} {card_text}"
    zone = session.get("timezone", "")
    deadline = owed_svc.pay_deadline(session, rule_from(booking, session)["cancelWindowHours"], booking.get("payMethod"), booking.get("cardTiming"))
    by = time.format_date_time(due_day(deadline, clock.business_now(), zone), zone, {"hour": None, "minute": None})
    pay_text = fill(BOOKING_COPY["requestPay"], coach=coach, amount=format.format_money(booking.get("priceCents", 0)), when=by)
    return f"{head} {pay_text}"


async def _waitlist_text(db: Db, booking: Booking, session: SessionView) -> str:
    rows = await db.query(
        repo.WAIT_POSITION,
        [booking.get("sessionId"), booking.get("waitlistedAt") or booking.get("createdAt"), booking.get("createdAt"), booking.get("id")],
    )
    n = rows[0]["n"] if rows else 1
    ends = f" {fill(BOOKING_COPY['waitEnds'], when=time.format_date_time(session['startsAt'], session['timezone']))}"
    if (booking.get("priceCents") or 0) <= 0:
        return f"{fill(BOOKING_COPY['waitFree'], n=str(n))}{ends}"
    method = booking.get("payMethod")
    if not method or method == "card":
        minutes = numbers.round_half_up((clock.ms(offer_expiry(session, clock.ms(clock.business_now()))) - clock.ms(clock.business_now())) / 60_000)
        if minutes >= 120:
            window = f"{numbers.round_half_up(minutes / 60)} hours"
        elif minutes >= 60:
            window = "1 hour"
        else:
            window = f"{minutes} minutes"
        amount = format.format_money(booking.get("priceCents", 0) + fees.processing_fee_cents(booking.get("priceCents", 0)))
        return f"{fill(BOOKING_COPY['waitCard'], n=str(n), window=window, amount=amount)}{ends}"
    coach = (text.split_words(text.trim(session.get("providerName", ""))) or [session.get("providerName", "")])[0]
    how_text = "in cash" if method == "cash" else f"by {PAY_METHOD_LABELS[method]}"
    base = fill(BOOKING_COPY["waitDirect"], n=str(n), coach=coach, amount=format.format_money(booking.get("priceCents", 0)), how=how_text)
    return f"{base}{ends}"


async def cancel_terms_for(db: Db, booking: Booking, session: SessionView, access: str, open_status: bool) -> CancellationTerms | None:
    started = clock.ms(records.as_dt(session["startsAt"])) <= clock.ms(clock.business_now())
    if not open_status and not started:
        return None
    claim_raw = await pay_direct.claim_for(db, "bookings", booking.get("id", ""))
    claim_raw = await pay_direct.claim_for(db, "bookings", booking.get("id", ""))
    money = await terms.booking_card(db, booking.get("id", ""))
    return terms.cancellation_terms(
        booking,
        session,
        clock.ms(clock.business_now()),
        by_provider=access == "provider",
        claim=pay_direct.sent_claim_of(claim_raw) if claim_raw else None,
        card_fee_cents=money.get("cardFeeCents"),
        card_cents=money.get("cardCents", 0),
    )


async def cancel_confirm_for(db: Db, booking: Booking, session: SessionView, access: str, open_status: bool, player_is_booker: bool = True) -> str | None:
    if not open_status or access == "provider":
        return None
    whose = "your" if player_is_booker else f"{(text.split_words(text.trim(booking.get('playerName', ''))) or [''])[0]}’s"
    claim_raw = await pay_direct.claim_for(db, "bookings", booking.get("id", ""))
    money = await terms.booking_card(db, booking.get("id", ""))
    summary = terms.cancellation_terms(
        booking,
        session,
        clock.ms(clock.business_now()),
        by_provider=False,
        claim=pay_direct.sent_claim_of(claim_raw) if claim_raw else None,
        card_fee_cents=money.get("cardFeeCents"),
        card_cents=money.get("cardCents", 0),
    )["summary"]
    return fill(
        BOOKING_COPY["cancelOne"],
        whose=whose,
        noun=OFFERING_NOUNS[session.get("kind", "private")],
        date=time.format_date_time(session["startsAt"], session.get("timezone", ""), {"hour": None, "minute": None}),
        money=summary,
    )


def _or_card_text(card_cents: int, other_ways: list[str], card_due_cents: int) -> str:
    ways = " or ".join("cash" if m == "cash" else PAY_METHOD_LABELS[m] for m in other_ways)
    return fill(TO_PAY_COPY["orCard"], amount=format.format_money(card_cents), ways=ways, card=format.format_money(card_due_cents))


async def balance_for(booking: Booking, session: SessionView, owed: OwedBooking | None, together: OrderOwed | None) -> BookingBalance:
    owed_now: OwedBooking | None = {**owed, "amountCents": together["cents"]} if owed and together else owed
    source = owed_now or {}
    claimed_from: ClaimColumns = {
        "sentMethod": source.get("sentMethod"),
        "sentAt": source.get("sentAt"),
        "sentCents": source.get("sentCents"),
        "sentBackCents": source.get("sentBackCents") or 0,
        "notReceivedAt": source.get("notReceivedAt"),
    }
    claim_open = bool(owed_now and pay_direct.sent_claim_of(claimed_from))
    left_cents = pay_direct.unclaimed(owed_now["amountCents"], pay_direct.sent_claim_of(claimed_from)) if owed_now else 0
    card_cents = 0 if claim_open or not owed_now else owed_now["amountCents"]
    if together:
        card_fee = fees.processing_fee_cents(card_cents)
    else:
        fee_booking: FeeBooking | None = (
            {"priceCents": booking.get("priceCents"), "feeShareCents": booking.get("feeShareCents")}
            if booking.get("status") in ("confirmed", "attended")
            else None
        )
        card_fee = fees.card_fee_now(card_cents, fee_booking)
    card_due_cents = card_cents + card_fee if booking.get("paymentStatus") == "failed" and card_cents > 0 else None
    other_ways = [m for m in ("venmo", "zelle", "cash") if m in (session.get("methods") or [])]
    or_card: OrCard | None = (
        {"plainCents": card_cents, "how": f"Pay {_or_card_text(card_cents, other_ways, card_due_cents)}"} if card_due_cents is not None and other_ways else None
    )
    return {
        "owedNow": owed_now,
        "leftCents": left_cents,
        "cardCents": card_cents,
        "cardFee": card_fee,
        "cardDueCents": card_due_cents,
        "orCard": or_card,
    }


def headline_ask_for(
    player_is_booker: bool | None,
    claim_text: str | None,
    wait_text: str | None,
    request_text: str | None,
    balance: BookingBalance,
    failed_at: datetime | None,
    cancel_back: CancelBack | None = None,
    saves_card: bool | None = None,
) -> HeadlineAsk:
    return HeadlineAsk(
        player_is_booker=player_is_booker,
        claim_text=claim_text,
        wait_text=wait_text,
        request_text=request_text,
        card_due_cents=balance["cardDueCents"],
        or_card=balance["orCard"],
        failed_at=failed_at,
        owed_cents=balance["leftCents"] or None,
        cancel_back=cancel_back,
        saves_card=saves_card,
    )


async def cancel_back_for(
    db: Db, booking: Booking, session: SessionView, access: str, paid: PaidSums | None, refunds: RefundViews, prepaid_left: int
) -> CancelBack | None:
    if booking.get("status") not in ("cancelled", "late_cancelled"):
        return None
    back = await maybe_one(db, repo.BACK_SUMS, [booking.get("id")])
    if access == "provider":
        refunds = await refunds_svc.refunds_for(
            db,
            {"bookingId": booking.get("id")},
            {"playerName": booking.get("playerName"), "payeeName": session.get("providerName"), "timeZone": session.get("timezone")},
        )
    direct = refunds["refundDirect"] or {}
    sent = refunds["refundSent"] or {}
    paid_n = (paid or {}).get("n", 0)
    paid_fee = (paid or {}).get("fee", 0)
    if booking.get("cancelReportedCents") is not None:
        direct_paid = booking["cancelReportedCents"] or 0
    elif booking.get("paymentStatus") == "paid_external":
        direct_paid = booking.get("priceCents", 0)
    else:
        direct_paid = 0
    return {
        "backPrice": (back or {}).get("back", 0),
        "backFee": (back or {}).get("fee_back", 0),
        "paidPrice": paid_n - paid_fee,
        "paidFee": paid_fee,
        "directPaid": direct_paid,
        "directBack": (direct.get("amountCents") or 0) + (sent.get("amountCents") or 0),
        "directMethod": sent.get("method") or direct.get("method"),
        "prepaidLeft": prepaid_left if access == "owner" else None,
    }


def headline_for(booking: Booking, session: SessionView, closed_together: str | None, ask: HeadlineAsk) -> BookingHeadline:
    base = headline_svc.booking_headline(booking, session, ask)
    return {**base, "title": closed_together} if closed_together else base


async def series_texts_for(db: Db, booking: Booking, session: SessionView, access: str) -> SeriesTexts:
    invited = booking.get("status") == "invited" and access != "provider"
    if invited:
        texts = await invite_svc.invite_texts(db, booking, session, {"all": BOOKING_COPY["confirmAll"], "one": BOOKING_COPY["confirmOne"]})
        invite, confirm_all = texts["invite"], texts["confirmAll"]
    else:
        invite, confirm_all = None, None
    booked_raw = {"summaryText": None, "seriesWaiting": None} if access == "provider" else await invite_svc.booked_texts(db, booking, session)
    closed_together = booked_raw["summaryText"] if booking.get("status") != "confirmed" else booked_raw.get("headerText")
    booked: SeriesBooked = {
        "summaryText": None if booking.get("status") != "confirmed" else booked_raw["summaryText"],
        "seriesWaiting": booked_raw["seriesWaiting"],
    }
    cancels: SeriesCancels = {"cancelLabel": None, "cancelAll": None} if access == "provider" else await invite_svc.series_cancel_texts(db, booking, session)
    return {"invite": invite, "confirmAll": confirm_all, "booked": booked, "cancels": cancels, "closedTogether": closed_together}


async def claim_texts_for(db: Db, booking: Booking, session: SessionView, access: str, owed: OwedBooking | None) -> ClaimTexts:
    claim = None if access == "provider" or not owed else pay_direct.sent_claim_of(owed)
    coach_first = (text.split_words(text.trim(session.get("providerName", ""))) or [session.get("providerName", "")])[0]
    if claim:
        claim_text: str | None = fill(
            BOOKING_COPY["claimPending"],
            coach=coach_first,
            amount=format.format_money(claim["amountCents"]),
            method=PAY_METHOD_LABELS[claim["method"]],
        )
    else:
        claim_text = None
    wait_text = await _waitlist_text(db, booking, session) if booking.get("status") == "waitlisted" and access != "provider" else None
    request_text = _request_text_for(booking, session) if booking.get("status") == "requested" and access != "provider" else None
    return {"claimText": claim_text, "waitText": wait_text, "requestText": request_text}


async def price_text_for(db: Db, booking: Booking, family: bool = True) -> tuple[OrderSummary | None, str | None]:
    order = await pay_orders_svc.order_summary(db, booking.get("orderId"), family)
    shown_rows = await maybe_one(db, repo.SHOWN_METHOD, [booking.get("id")])
    shown = (shown_rows or {}).get("method", booking.get("payMethod"))
    chosen = chosen_price_text(booking, shown)
    return order, f"{order['text']} · {chosen.split(' · ')[-1]}" if order and chosen else chosen


async def load_booking(db: Db, booking_id: str) -> tuple[Booking, SessionView, bool, RefundSums | None, PaidSums | None]:
    booking = await records.require_booking(db, booking_id)
    session, pending, payment, paid = await asyncio.gather(
        sched_sessions.get_session(db, booking["sessionId"]),
        maybe_one(db, repo.PENDING_PAYMENT, [booking.get("id")]),
        maybe_one(db, repo.REFUND_SUMS, [booking.get("id")]),
        maybe_one(db, repo.PAID_SUMS, [booking.get("id")]),
    )
    assert session is not None
    booking["cancelReasonKey"] = booking.get("cancelReasonKey") or session.get("cancelReasonKey")
    booking["cancelNote"] = booking.get("cancelNote") or session.get("cancelNote")
    return booking, session, pending is not None, payment, paid
