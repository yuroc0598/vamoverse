from __future__ import annotations

from typing import TYPE_CHECKING, Any, Literal

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import AppError, fail
from app.domains.bookings.repo import requests as repo
from app.domains.bookings.service import join_cards_many
from app.domains.bookings.service import request_cards as cards
from app.domains.bookings.service import request_versions as versions
from app.domains.bookings.service import sent as sent_svc
from app.domains.bookings.service.allocation import admit_max, apply_allocation, decide_allocation, promote_waitlist, use_prepaid_on_booking
from app.domains.bookings.service.booking_updates_waitlist import post_waitlist_left_update, post_waitlist_update
from app.domains.bookings.service.join_updates import announce_join
from app.domains.bookings.service.records import (
    as_dt,
    booking_lite,
    choice_of,
    dead_offer,
    expired_offer_tap_message,
    get_booking,
    lock_booking,
    notify_booker,
    notify_provider,
    one_on_one_clash,
    seat_genders,
    set_choice,
    when,
)
from app.domains.bookings.service.request_take import confirm_take as _confirm_take
from app.domains.bookings.service.running_place import let_in
from app.domains.bookings.service.seating import choose as choose_method
from app.domains.bookings.service.settling import cancel_pending_checkouts
from app.domains.payments.service.direct import pay_line
from app.domains.payments.service.purposes import freeze_payment_purpose
from app.domains.schedule.service.sessions import require_session
from app.shared.names import first_name
from app.shared.pay_methods import collection_of

if TYPE_CHECKING:
    from app.domains.bookings.types import Allocation, Booking, BookingStatus, JoinCard, TakeOfferNext, WaitPlace
    from app.domains.schedule.types import SessionView


def _card_conflict(reason: str, message: str, card: JoinCard) -> AppError:
    return fail.conflict(message, {"reason": reason, "card": card})


def _place_conflict(reason: str, message: str, place: WaitPlace) -> AppError:
    return fail.conflict(message, {"reason": reason, "place": place})


async def _card_details(t: Db, booking_id: str, viewer: cards.Viewer) -> dict[str, Any]:
    try:
        return {"card": await cards.read_join_card(t, booking_id, viewer)}
    except AppError as error:
        if error.code != "not_found":
            raise
        booking = await get_booking(t, booking_id)
        return {"booking": {"id": booking_id, "status": booking["status"] if booking else None}}


async def _place_details(t: Db, booking_id: str, viewer: cards.Viewer) -> dict[str, Any]:
    try:
        return {"place": await cards.read_wait_place(t, booking_id, viewer)}
    except AppError as error:
        if error.code != "not_found":
            raise
        booking = await get_booking(t, booking_id)
        return {"booking": {"id": booking_id, "status": booking["status"] if booking else None}}


def _details_conflict(reason: str, message: str, details: dict[str, Any]) -> AppError:
    return fail.conflict(message, {"reason": reason, **details})


async def read_join_cards(t: Db, booking_ids: list[str], viewer: cards.Viewer) -> dict[str, JoinCard]:
    return await join_cards_many.read_join_cards_many(t, booking_ids, viewer)


def admittable(status: BookingStatus, scheduled: bool, started: bool, room_to_admit: bool) -> bool:
    return status == "waitlisted" and scheduled and not started and room_to_admit


async def accept_join_request(t: Db, booking_id: str, version: str | None, allow_over_limit: bool) -> JoinCard:
    locked = await lock_booking(t, booking_id)
    session: SessionView = locked["session"]
    booking: Booking = locked["booking"]
    details = await _card_details(t, booking_id, "coach")
    if booking["status"] != "requested":
        raise _details_conflict("already_answered", "This request was already handled.", details)
    card = details["card"]
    if card["changed"]:
        raise _card_conflict("request_changed", "The class changed after the player asked.", card)
    if not card["verified"]:
        raise _card_conflict("not_verified", "We didn’t record what the player saw. Ask them to ask again.", card)
    parsed = versions.parse(version)
    if parsed is None or parsed.get("rid") != booking_id:
        raise _details_conflict("version_changed", "This card changed. Look at it again.", details)
    if session["status"] != "scheduled":
        raise _card_conflict("session_cancelled", "This class was cancelled.", card)
    if session["started"]:
        raise _card_conflict("session_started", "This class has started.", card)
    invite_id = await cards.open_invite_for(t, session["id"], booking["playerId"], booking_id)
    if invite_id is not None:
        await t.query(repo.REQ_SUPERSEDE, [booking_id, "invite_sent"])
        ended = await cards.read_join_card(t, booking_id, "coach")
        raise _card_conflict("invite_sent", "An invite went out for this class meanwhile.", ended)
    counts = await cards.klass_counts(t, session)
    if parsed.get("booked") != counts["booked"] or parsed.get("capacity") != session["capacity"] or parsed.get("held") != counts["offeredHeld"]:
        fresh = await cards.read_join_card(t, booking_id, "coach")
        raise _card_conflict("players_changed", "Who is on this class changed.", fresh)
    if counts["booked"] >= session["capacity"] and not allow_over_limit:
        raise _card_conflict("class_full", "This class is full. Letting the player in goes over the limit.", card)
    if counts["booked"] >= session["capacity"] and counts["booked"] + 1 > admit_max(session["kind"]):
        raise _card_conflict("capacity_max", "This kind of lesson has no room for one more.", card)
    if await one_on_one_clash(t, session):
        raise _card_conflict("clash", "You already have a booked session at that time.", card)
    allocation: Allocation = {
        "status": "confirmed",
        "paymentStatus": "none" if session["priceCents"] <= 0 else "due",
        "packagePurchaseId": None,
        "expiresAt": None,
        "checkout": None,
    }
    way = await let_in(t, session, booking)
    await apply_allocation(t, booking["id"], session, booking["bookedByUserId"], allocation)
    await t.query(repo.REQ_ACCEPTED_MARK, [booking_id])
    coach = first_name(session["providerName"])
    name = first_name(booking["playerName"])
    body = f"{when(session)}. {coach} let {name} in.{pay_line(session['priceCents'], session['providerName'], way)}"
    await notify_booker(t, dict(booking), "booking.approved", f"Approved for {session['title']}", body)
    await announce_join(t, booking_id)
    return await cards.read_join_card(t, booking_id, "coach")


async def waitlist_join_request(t: Db, booking_id: str, version: str | None) -> JoinCard:
    locked = await lock_booking(t, booking_id)
    booking: Booking = locked["booking"]
    session: SessionView = locked["session"]
    details = await _card_details(t, booking_id, "coach")
    parsed = versions.parse(version)
    if parsed is None or parsed.get("rid") != booking_id:
        raise _details_conflict("version_changed", "This card changed. Look at it again.", details)
    if booking["status"] != "requested":
        raise _details_conflict("already_answered", "This request was already handled.", details)
    card = details["card"]
    if session["status"] != "scheduled":
        raise _card_conflict("session_cancelled", "This class was cancelled.", card)
    if session["started"]:
        raise _card_conflict("session_started", "This class has started.", card)
    await t.query(repo.REQ_TO_WAITLIST, [booking_id])
    pos = await cards.wait_position(t, session["id"], booking_id)
    await post_waitlist_update(t, booking_lite(booking), dict(session), pos)
    await notify_booker(
        t,
        dict(booking),
        "join.waitlisted",
        f"On the waitlist for {session['title']}",
        f"{when(session)}. You’re #{pos} in line, at no charge.",
    )
    await announce_join(t, booking_id)
    return await cards.read_join_card(t, booking_id, "coach")


async def decline_join_request(t: Db, booking_id: str, version: str | None) -> JoinCard:
    locked = await lock_booking(t, booking_id)
    booking: Booking = locked["booking"]
    session: SessionView = locked["session"]
    details = await _card_details(t, booking_id, "coach")
    parsed = versions.parse(version)
    if parsed is None or parsed.get("rid") != booking_id:
        raise _details_conflict("version_changed", "This card changed. Look at it again.", details)
    if booking["status"] != "requested":
        raise _details_conflict("already_answered", "This request was already handled.", details)
    await t.query(repo.REQ_DECLINE, [booking_id])
    await notify_booker(
        t,
        dict(booking),
        "booking.declined",
        f"Not this time: {session['title']}",
        f"{session['providerName']} suggests a different session for you. Check their page for other times.",
    )
    await announce_join(t, booking_id)
    return await cards.read_join_card(t, booking_id, "coach")


async def take_back_request(t: Db, booking_id: str, version: str | None) -> JoinCard:
    locked = await lock_booking(t, booking_id)
    booking: Booking = locked["booking"]
    details = await _card_details(t, booking_id, "family")
    parsed = versions.parse(version)
    if parsed is None or parsed.get("rid") != booking_id:
        raise _details_conflict("version_changed", "This card changed. Look at it again.", details)
    if booking["status"] != "requested":
        raise _details_conflict("already_answered", "This request is already over.", details)
    await close_request_as_taken_back(t, booking_id)
    await announce_join(t, booking_id)
    return await cards.read_join_card(t, booking_id, "family")


async def close_request_as_taken_back(t: Db, booking_id: str) -> bool:
    booking = await get_booking(t, booking_id, for_update=True)
    if booking is None or booking["status"] != "requested":
        return False
    await t.query(repo.REQ_WITHDRAW, [booking_id, "taken_back"])
    await emit_taken_back_line(t, booking_id)
    return True


async def emit_taken_back_line(t: Db, booking_id: str) -> bool:
    booking = await get_booking(t, booking_id)
    if booking is None:
        return False
    asker = await maybe_one(t, repo.BOOKING_ASKER_NAME, [booking_id])
    name = first_name(asker["name"]) if asker else first_name(booking["playerName"])
    session = await require_session(t, booking["sessionId"])
    await notify_provider(t, session, "join.taken_back", f"{name} took the request back", f"{session['title']}, {when(session)}.")
    return True


async def resolve_dead_offer(t: Db, booking_id: str) -> bool:
    booking = await get_booking(t, booking_id)
    session = await require_session(t, booking["sessionId"]) if booking is not None else None
    if booking is None or session is None or not dead_offer(booking, session["started"]):
        return False
    if booking["status"] == "offered":
        await expire_offer_now(t, booking_id)
    return True


async def expire_offer_now(t: Db, booking_id: str) -> bool:
    booking = await get_booking(t, booking_id)
    done = await t.query(repo.OFFER_EXPIRE_ONE, [booking_id])
    if not done:
        return False
    assert booking is not None
    session = await require_session(t, booking["sessionId"])
    await cancel_pending_checkouts(t, booking_id)
    from app.domains.todo.service.offer_endings import write_offer_ended

    await write_offer_ended(t, "expired", booking_id=booking_id, ended_at=booking.get("offerExpiresAt"))
    await notify_booker(
        t, dict(booking), "booking.expired", f"Spot released: {session['title']}", "The time to confirm ran out, so the spot went to the next player."
    )
    await promote_waitlist(t, session)
    return True


async def leave_waitlist(t: Db, booking_id: str, version: str | None) -> WaitPlace:
    locked = await lock_booking(t, booking_id)
    booking: Booking = locked["booking"]
    session: SessionView = locked["session"]
    details = await _place_details(t, booking_id, "family")
    parsed = versions.parse(version)
    if parsed is None or parsed.get("rid") != booking_id:
        raise _details_conflict("version_changed", "This page changed. Look at it again.", details)
    if booking["status"] != "waitlisted":
        raise _details_conflict("not_waiting", "This place in line is already over.", details)
    place = details["place"]
    if parsed.get("pos") != place["position"]:
        raise _place_conflict("position_changed", "Your place in line changed.", place)
    await t.query(repo.REQ_WITHDRAW, [booking_id, "left"])
    await post_waitlist_left_update(t, booking_lite(booking), dict(session), booking_id)
    await notify_provider(t, session, "waitlist.left", f"{booking['playerName']} left the waitlist", f"{session['title']}, {when(session)}.")
    await notify_booker(t, dict(booking), "waitlist.left", "You left the waitlist", f"{session['title']}, {when(session)}.")
    return await cards.read_wait_place(t, booking_id, "family")


async def decline_offer(t: Db, booking_id: str, version: str | None) -> WaitPlace:
    locked = await lock_booking(t, booking_id)
    booking: Booking = locked["booking"]
    session: SessionView = locked["session"]
    details = await _place_details(t, booking_id, "family")
    parsed = versions.parse(version)
    if parsed is None or parsed.get("rid") != booking_id:
        raise _details_conflict("version_changed", "This page changed. Look at it again.", details)
    if session["started"]:
        raise _details_conflict("session_started", "This class has started.", details)
    if booking["status"] == "expired":
        raise _details_conflict("offer_expired", "This offer expired.", details)
    if booking["status"] != "offered":
        raise _details_conflict("not_offered", "This offer is already over.", details)
    place = details["place"]
    if booking["offerExpiresAt"] is not None and clock.ms(as_dt(booking["offerExpiresAt"])) <= clock.ms(clock.business_now()):
        raise _place_conflict("offer_expired", "This offer expired.", place)
    await t.query(repo.REQ_WITHDRAW, [booking_id, "left"])
    await cancel_pending_checkouts(t, booking_id)
    from app.domains.todo.service.offer_endings import write_offer_ended

    await write_offer_ended(t, "declined", booking_id=booking_id)
    await notify_booker(
        t, dict(booking), "waitlist.gave_up", "Spot given up", f"The spot in {session['title']} went to the next person. You left the waitlist."
    )
    await promote_waitlist(t, session)
    return await cards.read_wait_place(t, booking_id, "family")


async def take_offer(
    t: Db,
    booking_id: str,
    version: str | None,
    method: Literal["card", "venmo", "zelle", "cash"] | None,
    sent: bool | None = None,
    use_credit: bool = False,
) -> TakeOfferNext:
    locked = await lock_booking(t, booking_id)
    booking: Booking = locked["booking"]
    session: SessionView = locked["session"]
    details = await _place_details(t, booking_id, "family")
    parsed = versions.parse(version)
    if parsed is None or parsed.get("rid") != booking_id:
        raise _details_conflict("version_changed", "This page changed. Look at it again.", details)
    if session["started"]:
        raise _details_conflict("session_started", "This class has started.", details)
    if booking["status"] == "expired":
        raise _details_conflict("offer_expired", "This offer expired.", details)
    if booking["status"] != "offered":
        raise _details_conflict("not_offered", "This offer is already over.", details)
    place = details["place"]
    if booking["offerExpiresAt"] is not None and clock.ms(as_dt(booking["offerExpiresAt"])) <= clock.ms(clock.business_now()):
        raise _place_conflict("offer_expired", "This offer expired.", place)
    if parsed.get("price") != booking["priceCents"] or parsed.get("exp") != versions.iso(booking["offerExpiresAt"]):
        raise _place_conflict("version_changed", "This offer changed. Look at it again.", place)
    choice = choose_method(session, method) if method is not None else choice_of(booking)
    if not use_credit and session["priceCents"] > 0 and collection_of(pay_method=choice["payMethod"], card_timing=choice["cardTiming"]) == "none":
        raise AppError("invalid_input", "Choose how you’ll pay.", {"reason": "method_required", "place": place})
    if method is not None:
        await set_choice(t, booking_id, choice)
    if use_credit:
        await t.query(repo.OFFER_TAKE_CONFIRM, [booking_id, "due"])
        await use_prepaid_on_booking(t, booking_id, booking["bookedByUserId"])
        updated = await _confirm_take(t, booking, session, booking_id, None)
        return {"booking": updated, "next": "confirmed", "checkoutUrl": None}
    if collection_of(pay_method=choice["payMethod"], card_timing=choice["cardTiming"]) == "direct" and choice["payMethod"] in ("venmo", "zelle"):
        if sent is False:
            updated = await get_booking(t, booking_id)
            assert updated is not None
            return {"booking": updated, "next": "mark_sent", "checkoutUrl": None}
        updated = await _confirm_take(t, booking, session, booking_id, "due")
        if sent is True:
            await sent_svc.mark_booking_sent(t, booking_id, choice["payMethod"])
            await freeze_payment_purpose(t, booking_id=booking_id)
            updated = await get_booking(t, booking_id)
            assert updated is not None
        return {"booking": updated, "next": "confirmed", "checkoutUrl": None}
    allocation = await decide_allocation(t, session, choice, booking["bookedByUserId"], "offered")
    if allocation["status"] == "confirmed":
        updated = await _confirm_take(t, booking, session, booking_id, allocation["paymentStatus"])
        return {"booking": updated, "next": "confirmed", "checkoutUrl": None}
    updated = await get_booking(t, booking_id)
    assert updated is not None
    if allocation["status"] != "confirmed":
        await t.query(repo.OFFER_TAKE_DUE, [booking_id])
        updated = await get_booking(t, booking_id)
        assert updated is not None
    if allocation["checkout"] is not None:
        return {"booking": updated, "next": "checkout", "checkoutUrl": None}
    return {"booking": updated, "next": "mark_sent", "checkoutUrl": None}


async def remove_from_waitlist(t: Db, booking_id: str, version: str | None) -> WaitPlace:
    locked = await lock_booking(t, booking_id)
    booking: Booking = locked["booking"]
    session: SessionView = locked["session"]
    details = await _place_details(t, booking_id, "coach")
    parsed = versions.parse(version)
    if parsed is None:
        raise _details_conflict("version_changed", "This page changed. Look at it again.", details)
    if parsed.get("rid") != booking_id:
        if parsed.get("sid") != session["id"]:
            raise _details_conflict("version_changed", "This page changed. Look at it again.", details)
        taken = len(await seat_genders(t, session["id"]))
        if parsed.get("seats") != taken or parsed.get("capacity") != session["capacity"]:
            raise _details_conflict("version_changed", "This page changed. Look at it again.", details)
    if session["started"]:
        return await cards.read_wait_place(t, booking_id, "coach")
    if await resolve_dead_offer(t, booking_id):
        ended = await cards.read_wait_place(t, booking_id, "coach")
        raise _place_conflict("offer_expired", expired_offer_tap_message(booking["playerName"]), ended)
    if booking["status"] not in ("waitlisted", "offered"):
        raise _details_conflict("not_waiting", "This place in line is already over.", details)
    held_seat = booking["status"] == "offered"
    await t.query(repo.REQ_WITHDRAW, [booking_id, "removed"])
    await cancel_pending_checkouts(t, booking_id)
    if held_seat:
        from app.domains.todo.service.offer_endings import write_offer_ended

        await write_offer_ended(t, "removed", booking_id=booking_id)
    await notify_booker(
        t,
        dict(booking),
        "waitlist.removed",
        "Taken off the waitlist",
        f"{session['providerName']} took {booking['playerName']} off the waitlist for {session['title']}. Nothing was booked or charged.",
    )
    if held_seat:
        await promote_waitlist(t, session)
    return await cards.read_wait_place(t, booking_id, "coach")
