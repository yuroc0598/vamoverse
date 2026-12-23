from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Literal

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.text import encode_uri_component, fill
from app.domains.bookings.repo import queries as repo
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service import confirmation as confirmation_svc
from app.domains.bookings.service import links, records
from app.domains.bookings.service import owed as owed_svc
from app.domains.bookings.service import prepaid as prepaid_svc
from app.domains.bookings.service import sent as sent_svc
from app.domains.bookings.service.booking_detail import (
    balance_for,
    cancel_confirm_for,
    cancel_terms_for,
    change_for,
    chosen_price_text,
    claim_texts_for,
    headline_for,
    load_booking,
    move_ask_for,
    order_owed,
    price_text_for,
    rescheduled_for,
    review_for,
    series_texts_for,
    share_text_for,
)
from app.domains.bookings.service.series_span import span_text
from app.domains.bookings.types import HeadlineAsk
from app.domains.payments.service import claim_checks as claim_checks_svc
from app.domains.payments.service import holds as holds_svc
from app.domains.payments.service import order_status as order_status_svc
from app.domains.payments.service import payhow as payhow_svc
from app.domains.payments.service import refunds_due as refunds_svc
from app.domains.payments.types import RefundViews
from app.domains.progress.repo.progress import LIVE_BOOKING_SQL
from app.domains.progress.service import progress as progress_svc
from app.domains.schedule.service import series_notice as notice_svc
from app.shared.order_status_label import open_claim_label
from app.shared.wording import (
    BOOKING_COPY,
    INVITE_COPY,
)

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import (
        Booking,
        BookingAccess,
        BookingDetail,
        BookingExtras,
        BookingPayFields,
        BookingStateFields,
        ConfirmationCtx,
        InviteGroup,
        MyBooking,
        OrderOwed,
        OwedBooking,
        PaidSums,
        PayMethodOffer,
        RefundSums,
    )
    from app.domains.schedule.types import SessionView


async def booking_access(db: Db, actor: Actor, booking: Booking, token: str | None = None) -> BookingAccess:
    if actor.get("providerId") == booking.get("providerId"):
        return "provider"
    if actor.get("userId") == booking.get("bookedByUserId"):
        return "owner"
    managed = booking.get("playerId") and await maybe_one(
        db,
        repo.MANAGED_PLAYER,
        [booking.get("playerId"), actor.get("userId")],
    )
    if managed:
        return "owner"
    if links.verify_booking_token(booking.get("id", ""), token):
        raise fail.forbidden(
            "This booking belongs to another account. Sign in with the mobile number or email it was booked with.",
            {"reason": "booking_other_account"},
        )
    raise fail.not_found("Booking")


async def _extras_for(
    db: Db, actor: Actor, booking: Booking, session: SessionView, access: str, owed: OwedBooking | None, player_is_booker: bool
) -> BookingExtras:
    prepaid_ok = access == "owner" and actor.get("userId") == booking.get("bookedByUserId") and prepaid_svc.can_use_prepaid_for_booking(booking, session)
    if prepaid_ok and not await prepaid_svc.prepaid_payment_block(db, booking.get("id", "")):
        prepaid_left = await prepaid_svc.prepaid_balance(db, actor.get("userId", ""), session)
    else:
        prepaid_left = 0
    if access == "provider":
        refunds: RefundViews = {"refundDirect": None, "refundSent": None}
    else:
        refunds = await refunds_svc.refunds_for(
            db,
            {"bookingId": booking.get("id")},
            {"playerName": booking.get("playerName"), "payeeName": session.get("providerName"), "timeZone": session.get("timezone")},
        )
    if access != "provider" and booking.get("status") == "held":
        kid = None if player_is_booker else (text.split_words(text.trim(booking.get("playerName", ""))) or [""])[0]
        hold = await holds_svc.held_for(db, "booking_id", booking.get("id", ""), booking.get("holdExpiresAt"), session.get("timezone", ""), kid)
    else:
        hold = None
    changeable = (
        access != "provider"
        and booking.get("status") in ("confirmed", "attended", "no_show", "late_cancelled")
        and booking.get("payMethod")
        and booking.get("payMethod") != "card"
        and booking.get("payMethod") not in (session.get("methods") or [])
        and booking.get("paymentStatus") in ("due", "failed")
        and not (owed or {}).get("sentAt")
    )
    if changeable:
        change_method: PayMethodOffer | None = {
            "title": BOOKING_COPY["howWillYouPay"],
            "options": payhow_svc.pay_options_for(**records.payable_kwargs(session)),
        }
    else:
        change_method = None
    return {"prepaidLeft": prepaid_left, "refunds": refunds, "hold": hold, "changeMethod": change_method}


@dataclass
class PaySnapshot:
    owed_now: OwedBooking | None
    together: OrderOwed | None
    card_cents: int
    card_fee: int
    paid: PaidSums | None
    payment: RefundSums | None


async def _pay_fields_for(db: Db, booking: Booking, access: str, snap: PaySnapshot) -> BookingPayFields:
    owed_now, together, card_cents, card_fee, paid, payment = snap.owed_now, snap.together, snap.card_cents, snap.card_fee, snap.paid, snap.payment
    return {
        "canPayBalance": bool((owed_now or {}).get("canPayByCard")) and access != "provider" and card_cents > 0,
        "payByCard": {"amountCents": card_cents, "processingFeeCents": card_fee, "totalCents": card_cents + card_fee}
        if (owed_now or {}).get("canPayByCard") and access != "provider" and card_cents > 0
        else None,
        "howToPay": None
        if access == "provider"
        else await sent_svc.booking_how_to_pay(
            db,
            booking if not together else {**booking, "playerName": together["players"]},
            owed_now,
        ),
        "paidCents": (paid or {}).get("n", 0),
        "paidFeeCents": (paid or {}).get("fee", 0),
        "refundedCents": (payment or {}).get("n", 0),
    }


async def _state_fields_for(
    db: Db, booking: Booking, session: SessionView, access: str, open_status: bool, player_is_booker: bool, token: str | None
) -> BookingStateFields:
    return {
        "moveAsk": await move_ask_for(db, booking, session, access),
        "change": await change_for(db, booking.get("id", "")),
        "paymentReview": await review_for(db, booking.get("id", "")),
        **await rescheduled_for(db, booking, session.get("timezone", "")),
        "cancelTerms": await cancel_terms_for(db, booking, session, access, open_status),
        "shareText": None if access == "provider" else await share_text_for(db, booking, session),
        "claimState": None if access == "provider" else await claim_checks_svc.claim_state_for(db, {"bookingId": booking.get("id")}),
        "calendarUrl": f"/api/bookings/{booking.get('id')}/calendar{'?t=' + encode_uri_component(token) if token else ''}"
        if booking.get("status") in ("confirmed", "held", "offered", "invited") and clock.ms(session["endsAt"]) > clock.ms(clock.business_now())
        else None,
        "cancelConfirm": await cancel_confirm_for(db, booking, session, access, open_status, player_is_booker),
    }


async def get_booking_detail(db: Db, actor: Actor, booking_id: str, token: str | None = None) -> BookingDetail:
    booking, session, pending, payment, paid = await load_booking(db, booking_id)
    access = await booking_access(db, actor, booking, token)
    open_status = booking.get("status") in OPEN_STATUSES and clock.ms(session["startsAt"]) > clock.ms(clock.business_now())
    owed = await owed_svc.get_owed(db, booking.get("id", ""), clock.business_now())
    booker_rows = await maybe_one(db, repo.PLAYER_USER, [booking.get("playerId")]) if booking.get("playerId") else None
    player_is_booker = (booker_rows or {}).get("userId") == booking.get("bookedByUserId") if booking.get("playerId") else True
    series = await series_texts_for(db, booking, session, access)
    invite, confirm_all = series["invite"], series["confirmAll"]
    booked, cancels = series["booked"], series["cancels"]
    closed_together = series["closedTogether"]
    order, price_text = await price_text_for(db, booking)
    claim_texts = await claim_texts_for(db, booking, session, access, owed)
    claim_text, wait_text, request_text = claim_texts["claimText"], claim_texts["waitText"], claim_texts["requestText"]
    together = None if access == "provider" or not owed or owed.get("sentAt") else await order_owed(db, booking)
    balance = await balance_for(booking, session, owed, together)
    failed_at = await owed_svc.failed_charge_at(db, booking.get("id", ""))
    hitting = session.get("kind") == "hitting"
    order_status = await order_status_svc.order_status_for(
        db, actor, {"kind": "booking", "id": booking.get("id")}, "receive" if access == "provider" else "pay"
    )
    ask = HeadlineAsk(
        player_is_booker=player_is_booker,
        claim_text=claim_text,
        wait_text=wait_text,
        request_text=request_text,
        card_due_cents=balance["cardDueCents"],
        or_card=balance["orCard"],
        failed_at=failed_at,
        owed_cents=balance["leftCents"] or None,
    )
    headline = headline_for(booking, session, closed_together, ask)
    ctx: ConfirmationCtx = {
        "booking": booking,
        "session": session,
        "access": access,
        "headline": headline,
        "grouped": bool(closed_together or booked["summaryText"] or order),
        "claimOpen": open_claim_label(order_status) is not None,
    }
    confirmation_title = await confirmation_svc.confirmation_title_for(db, actor, ctx)
    avatar_rows = await db.query(repo.COACH_AVATAR, [session.get("providerUserId")])
    focus_rows = await progress_svc.session_focus(db, [booking["sessionId"]])
    tags = await progress_svc.booking_tags(db, booking.get("id", ""))
    can_edit_tags = access == "owner" and f"'{booking.get('status')}'" in LIVE_BOOKING_SQL
    extras = await _extras_for(db, actor, booking, session, access, owed, player_is_booker)
    prepaid_left, hold = extras["prepaidLeft"], extras["hold"]
    refunds, change_method = extras["refunds"], extras["changeMethod"]
    pay_fields = await _pay_fields_for(db, booking, access, PaySnapshot(balance["owedNow"], together, balance["cardCents"], balance["cardFee"], paid, payment))
    state_fields = await _state_fields_for(db, booking, session, access, open_status, player_is_booker, token)
    detail: BookingDetail = {
        "order": order,
        "orderStatus": order_status,
        "coachPhoto": (avatar_rows[0]["photo"] if avatar_rows else None),
        "focus": None if hitting else progress_svc.focus_view(focus_rows.get(booking["sessionId"], [])),
        "tags": None if hitting else {**progress_svc.focus_view(tags), "canEdit": can_edit_tags},
        "prepaidLessonsLeft": prepaid_left,
        "balanceDueCents": balance["leftCents"],
        **pay_fields,
        **refunds,
        "hold": hold,
        **state_fields,
        "booking": booking,
        "session": session,
        "playerName": order["playersText"] if order else booking.get("playerName"),
        "pendingPayment": pending,
        "access": access,
        "headline": headline,
        "confirmationTitle": confirmation_title,
        "confirmAll": confirm_all,
        "invite": invite,
        **booked,
        **cancels,
        "priceText": price_text,
        "suggestedMethod": invite["preferredMethod"] if invite else None,
        "changeMethod": change_method,
    }
    return detail


async def list_my_bookings(db: Db, user_id: str, scope: Literal["upcoming", "past"]) -> list[MyBooking]:
    at = clock.business_now()
    rows = await db.query(
        repo.my_bookings(scope == "upcoming"),
        [user_id, ("held", "invited", "requested", "confirmed", "waitlisted", "offered"), at],
    )
    if not rows:
        return []
    session_rows = await db.query(repo.SESSIONS_BY_IDS, [[*dict.fromkeys(r["sessionId"] for r in rows)]])
    by_id = {s["id"]: s for s in session_rows}
    self_rows = await db.query(repo.PLAYER_IDS_OF_USER, [user_id])
    self_ids = {p["id"] for p in self_rows}
    payer_status = await order_status_svc.payer_statuses(db, user_id, {"bookingIds": [r["id"] for r in rows]})
    groups: dict[str, list[dict[str, Any]]] = {}
    if scope == "upcoming":
        for r in rows:
            if r.get("status") == "invited" and r.get("playerId"):
                key = f"{r.get('offeringId')}:{r.get('playerId')}"
                groups[key] = [*groups.get(key, []), r]
    out: list[MyBooking] = []
    for row in rows:
        shown_method = row.pop("shownMethod")
        group = groups.get(f"{row.get('offeringId')}:{row.get('playerId')}", []) if row.get("status") == "invited" and row.get("playerId") else []
        if len(group) > 1 and group[0]["id"] != row.get("id"):
            continue
        session = by_id[row["sessionId"]]
        invite_group: InviteGroup | None = None
        if len(group) > 1:
            spanned = span_text([by_id[g["sessionId"]] for g in group], session["timezone"])
            whose = (
                "Your" if row.get("playerId") in self_ids else f"{(text.split_words(text.trim(row.get('playerName', ''))) or [row.get('playerName', '')])[0]}’s"
            )
            invite_group = {
                "text": fill(
                    INVITE_COPY["homeGroup"],
                    whose=whose,
                    lessons=notice_svc.lessons_noun(session.get("kind", "private")),
                    days=spanned["days"],
                    range=spanned["range"],
                    n=str(len(group)),
                ),
                "count": len(group),
                "actionLabel": INVITE_COPY["homeGroupAction"],
            }
        out.append(
            {
                "id": row["id"],
                "sessionId": row["sessionId"],
                "offeringId": row["offeringId"],
                "providerId": row["providerId"],
                "playerId": row["playerId"],
                "playerName": row["playerName"],
                "bookedByUserId": row["bookedByUserId"],
                "status": row["status"],
                "payMethod": row["payMethod"],
                "cardTiming": row["cardTiming"],
                "priceCents": row["priceCents"],
                "processingFeeCents": row["processingFeeCents"],
                "paymentStatus": row["paymentStatus"],
                "packagePurchaseId": row["packagePurchaseId"],
                "holdExpiresAt": row["holdExpiresAt"],
                "movedByCoach": row["movedByCoach"],
                "orderId": row["orderId"],
                "feeShareCents": row["feeShareCents"],
                "canShowPayerCardStatus": row["canShowPayerCardStatus"],
                "offerExpiresAt": row["offerExpiresAt"],
                "waitlistedAt": row["waitlistedAt"],
                "createdAt": row["createdAt"],
                "session": session,
                "priceText": chosen_price_text(row, shown_method),
                "inviteGroup": invite_group,
                "orderStatus": payer_status({"kind": "booking", "id": row.get("id")}),
            }
        )
    return out
