from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from app.core.db import Db, maybe_one
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.core.text import fill
from app.domains.bookings.repo import placing as repo
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service.allocation import apply_allocation, decide_allocation, outcome_message
from app.domains.bookings.service.booking_updates import (
    post_confirm_update_or_system,
    post_invite_update,
)
from app.domains.bookings.service.booking_updates_waitlist import post_waitlist_update
from app.domains.bookings.service.prepaid import take_prepaid_lesson
from app.domains.bookings.service.records import choice_of, invite_expiry, notify_booker, notify_provider, one_on_one_clash, payable, set_choice, when
from app.domains.chat.service.threads import is_repeating_offering, session_thread
from app.domains.payments.service.payhow import choose_pay_method
from app.domains.students.service.joining import add_client
from app.shared.format import format_money, kind_noun
from app.shared.names import first_name
from app.shared.time import format_date_time
from app.shared.wording import ADMIT_COPY, BOOKING_COPY, ORDER_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Player
    from app.domains.bookings.types import Allocation, Booking, BookingLite, Eligibility, PlaceOrder, PlaceResult, SeatAsk
    from app.domains.payments.types import PayChoice
    from app.domains.schedule.types import SessionView
    from app.shared.types import PayMethod


def choose(session: SessionView, method: Literal["card", "venmo", "zelle", "cash"] | None) -> PayChoice:
    p = payable(session)
    return choose_pay_method(method, price_cents=p["priceCents"], methods=p["methods"], card_timing=p["cardTiming"], takes_cards=p["takesCards"])


def at_invited_price(session: SessionView, booking: Booking) -> SessionView:
    return {**session, "priceCents": booking["priceCents"] if session["priceCents"] > 0 else 0}


def choose_for_invite(session: SessionView, method: PayMethod | None) -> PayChoice:
    if method is None and session["priceCents"] > 0:
        raise fail.bad_request("Choose how you’ll pay.", {"reason": "method_required"})
    return choose(session, method)


def already_invited_error(player: Player, booked_by_user_id: str | None, booking_id: str) -> AppError:
    if booked_by_user_id is not None and player.get("userId") == booked_by_user_id:
        message = ORDER_COPY["alreadyInvitedYou"]
    else:
        message = fill(ORDER_COPY["alreadyInvited"], name=first_name(player.get("displayName", "")))
    return fail.conflict(message, {"reason": "already_invited", "bookingId": booking_id, "playerId": player.get("id")})


async def existing_booking(
    t: Db, session: SessionView, player: Player, use_credit: bool, by_provider: bool | None, booked_by_user_id: str | None = None
) -> PlaceResult | None:
    existing = await maybe_one(t, repo.EXISTING, [session["id"], player["id"], list(OPEN_STATUSES)])
    if existing is None:
        return None
    if not by_provider and existing["status"] == "invited":
        raise already_invited_error(player, booked_by_user_id, existing["id"])
    if use_credit and not by_provider and existing["paymentStatus"] != "credit":
        raise fail.conflict("This lesson is already booked. Open the booking to see how you can pay.", {"reason": "prepaid_existing_booking"})
    pending = await maybe_one(t, repo.PENDING_CHECKOUT, [existing["id"]])
    pending_id = pending["id"] if pending else None
    return {"booking": existing, "paymentId": pending_id, "message": outcome_message(existing["status"], session, pending_id, choice_of(existing))}


async def insert_booking(t: Db, session: SessionView, player: Player, booked_by_user_id: str, order: PlaceOrder | None) -> tuple[str, BookingLite]:
    booking_id = new_id("bkg")
    lite: BookingLite = {
        "id": booking_id,
        "providerId": session["providerId"],
        "playerId": player["id"],
        "playerName": player["displayName"],
        "bookedByUserId": booked_by_user_id,
    }
    await t.query(
        repo.INSERT_BOOKING,
        [
            booking_id,
            session["id"],
            session["offeringId"],
            session["providerId"],
            player["id"],
            player["displayName"],
            booked_by_user_id,
            session["priceCents"],
            order["id"] if order else None,
            order["feeShareCents"] if order else None,
            order.get("position") if order else None,
            int(session["cancelWindowHours"]),
            int(session["lateCancelFeePct"]),
            int(session["noShowFeePct"]),
        ],
    )
    return booking_id, lite


async def announce_booking(t: Db, session: SessionView, player: Player, by_provider: bool | None) -> None:
    if not by_provider:
        await add_client(t, session["providerId"], player["id"], "booking")
    if (session["kind"] == "group" or session["kind"] == "semi_private") and await is_repeating_offering(t, session["offeringId"]):
        await session_thread(
            t,
            {
                "id": session["id"],
                "offeringId": session["offeringId"],
                "providerId": session["providerId"],
                "title": session["title"],
                "audience": session["audience"],
                "startsAt": session["startsAt"],
                "timezone": session["timezone"],
            },
        )


async def place_requested(t: Db, session: SessionView, player: Player, booking_id: str, method: PayMethod | None, eligibility: Eligibility) -> None:
    if method is not None:
        await set_choice(t, booking_id, choose(session, method))
    await notify_provider(
        t, session, "booking.requested", f"{player['displayName']} asked to join", f"{session['title']}, {when(session)}. {eligibility['reason']}"
    )


async def place_waitlisted(t: Db, session: SessionView, player: Player, booking_id: str, lite: BookingLite, method: PayMethod | None) -> None:
    if method is not None:
        await set_choice(t, booking_id, choose(session, method))
    await t.query(repo.WAITLIST_UPDATE, [booking_id])
    pos = (await t.query(repo.WAITLIST_POS, [session["id"], booking_id]))[0]["pos"]
    await post_waitlist_update(t, lite, dict(session), pos)
    await notify_provider(
        t,
        session,
        "booking.waitlisted",
        fill(ADMIT_COPY["waitingNotice"], name=player["displayName"], what=f"{session['title']} · {when(session)}"),
        "",
        f"booking.waitlisted:{booking_id}",
    )


async def place_seated(t: Db, ask: SeatAsk, booking_id: str, lite: BookingLite, prepaid: bool) -> str | None:
    session, player, booked_by_user_id = ask.session, ask.player, ask.booked_by_user_id
    by_provider, method, order, quiet = ask.by_provider, ask.method, ask.order, ask.quiet
    if await one_on_one_clash(t, session) and not (by_provider and ask.allow_overlap):
        raise fail.conflict(fill(BOOKING_COPY["coachBusy"], coach=first_name(session["providerName"])), {"reason": "coach_busy"})
    if by_provider:
        allocation: Allocation = {
            "status": "invited",
            "paymentStatus": "none" if session["priceCents"] <= 0 else "due",
            "packagePurchaseId": None,
            "expiresAt": invite_expiry(session),
            "checkout": None,
        }
    elif prepaid:
        allocation = {
            "status": "confirmed",
            "paymentStatus": "credit",
            "packagePurchaseId": await take_prepaid_lesson(t, booked_by_user_id, session),
            "expiresAt": None,
            "checkout": None,
        }
    else:
        choice = choose(session, method)
        await set_choice(t, booking_id, choice)
        allocation = await decide_allocation(t, session, choice, booked_by_user_id, "held", weekly=ask.weekly)
    payment_id = await apply_allocation(t, booking_id, session, booked_by_user_id, allocation, order)
    if allocation["status"] == "confirmed" and not order:
        await post_confirm_update_or_system(t, [lite], dict(session), "coach" if by_provider else "family")
    elif allocation["status"] == "invited" and by_provider:
        await post_invite_update(t, lite, dict(session))
    who = "you" if player["userId"] == booked_by_user_id else first_name(player["displayName"])
    what = f"a {kind_noun(session['kind'])} on {when(session)}"
    if not quiet and allocation["status"] == "confirmed":
        if by_provider:
            title = f"{session['providerName']} booked {who} into {what}"
            body = f"At {session['locationName']}." if session["locationName"] else ""
        else:
            title = f"You’re booked: {session['title']}"
            body = f"{when(session)}{f' at {session["locationName"]}' if session['locationName'] else ''}."
        await notify_booker(t, {"id": booking_id, "bookedByUserId": booked_by_user_id}, "booking.confirmed", title, body)
        if not by_provider:
            await notify_provider(t, session, "booking.new", f"{player['displayName']} booked", f"{session['title']}, {when(session)}.")
    elif not quiet and allocation["status"] == "invited":
        invited_expires = allocation["expiresAt"]
        assert invited_expires is not None
        confirm_by = f"{fill(BOOKING_COPY['confirmBy'], when=format_date_time(invited_expires, session['timezone']))} to keep the spot."
        await notify_booker(
            t,
            {"id": booking_id, "bookedByUserId": booked_by_user_id},
            "booking.invited",
            f"{session['providerName']} added {who} to {what}",
            f"{format_money(session['priceCents'])}. {confirm_by}" if session["priceCents"] > 0 else confirm_by,
        )
    return payment_id
