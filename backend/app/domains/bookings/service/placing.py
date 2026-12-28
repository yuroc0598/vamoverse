from __future__ import annotations

import re
from importlib import import_module
from typing import TYPE_CHECKING, Literal

from app.core import clock, text
from app.core.db import Db, maybe_one, tx
from app.core.errors import AppError, fail
from app.domains.accounts.service.first_join import record_booking_first_join
from app.domains.accounts.service.guardians import assert_junior_bookable
from app.domains.accounts.service.players import lock_live_player
from app.domains.bookings.repo import commands as commands_repo
from app.domains.bookings.repo import placing as repo
from app.domains.bookings.repo import records as booking_repo
from app.domains.bookings.service.allocation import (
    admit_existing_waiter,
    admit_max,
    apply_allocation,
    decide_allocation,
    notify_added_series,
    outcome_message,
)
from app.domains.bookings.service.blocks import close_invite_request
from app.domains.bookings.service.booking_rule import rule_from
from app.domains.bookings.service.booking_updates import (
    post_confirm_update_or_system,
    post_confirm_update_or_system_for_ids,
)
from app.domains.bookings.service.booking_updates_waitlist import post_waitlist_update
from app.domains.bookings.service.eligibility import check_eligibility
from app.domains.bookings.service.invites import confirmed_notice, mark_invite_notices_done, refuse_dead_invite
from app.domains.bookings.service.join_updates import announce_join
from app.domains.bookings.service.owed import pay_deadline
from app.domains.bookings.service.payment_scope import is_per_lesson
from app.domains.bookings.service.prepaid import require_prepaid_choice
from app.domains.bookings.service.records import (
    as_dt,
    assert_not_started,
    booking_lite,
    choice_of,
    get_booking,
    invite_expiry,
    is_weekly,
    lock_booking,
    lock_session,
    no_effects,
    notify_booker,
    notify_provider,
    one_on_one_clash,
    require_booking,
    seat_genders,
    set_choice,
    when,
)
from app.domains.bookings.service.repeat_card import repeat_card_bookings
from app.domains.bookings.service.running_place import let_in, place_kept, place_runs, room_beside
from app.domains.bookings.service.seating import (
    announce_booking,
    at_invited_price,
    choose_for_invite,
    existing_booking,
    insert_booking,
    place_requested,
    place_seated,
    place_waitlisted,
)
from app.domains.bookings.service.settling import cancel_pending_charges, cancel_pending_checkouts, refund_booking_up_to
from app.domains.bookings.service.terms import booking_card_cents
from app.domains.bookings.types import SeatAsk
from app.domains.schedule.service.sessions import require_session
from app.domains.students.service.joining import add_client
from app.shared.due_day import due_day
from app.shared.format import format_money, name_list
from app.shared.names import first_name
from app.shared.time import format_date_time, format_time
from app.shared.wording import ADMIT_COPY, ERROR_REASONS, INVITE_COPY, ORDER_COPY, TOLD_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Player
    from app.domains.bookings.types import AcceptInvite, AddedSession, AddPlayersResult, Allocation, Booking, PlaceResult
    from app.domains.payments.types import PayChoice
    from app.domains.schedule.types import SessionView
    from app.domains.settlement.types import Effects


async def place_booking(t: Db, *, ask: SeatAsk, use_credit: bool) -> PlaceResult:
    session, player, booked_by_user_id = ask.session, ask.player, ask.booked_by_user_id
    by_provider, method, order = ask.by_provider, ask.method, ask.order
    await lock_live_player(t, player["id"])
    found = await existing_booking(t, session, player, use_credit, by_provider, booked_by_user_id)
    if found is not None and not (ask.supersedes_request_id is not None and found["booking"].get("id") == ask.supersedes_request_id):
        return found
    if session["status"] != "scheduled":
        raise fail.conflict("This session was cancelled.")
    if session["offeringStatus"] != "active":
        raise fail.conflict("This session is no longer offered.")
    if clock.ms(as_dt(session["startsAt"])) <= clock.ms(clock.business_now()):
        raise fail.conflict("This session has already started.")
    if not by_provider and booked_by_user_id == session["providerUserId"]:
        raise fail.forbidden(ERROR_REASONS["own_session"], {"reason": "own_session"})
    await assert_junior_bookable(t, player)
    genders = await seat_genders(t, session["id"])
    eligibility = check_eligibility(session, player, len([g for g in genders if g == player["gender"]]))
    if not eligibility["ok"] and not by_provider:
        raise fail.forbidden(eligibility["reason"])
    if ask.version is not None or ask.supersedes_request_id is not None:
        offers = import_module("app.domains.bookings.service.request_offers")
        await offers.check_ask_version(t, session, player["id"], ask.version, ask.supersedes_request_id, booked_by_user_id)
    booking_id, lite = await insert_booking(t, session, player, booked_by_user_id, order)
    if ask.supersedes_request_id is not None:
        offers = import_module("app.domains.bookings.service.request_offers")
        await offers.link_reask(t, booking_id, ask.supersedes_request_id)
    await announce_booking(t, session, player, by_provider)
    payment_id: str | None = None
    prepaid = not by_provider and use_credit
    if prepaid:
        require_prepaid_choice(session, method, order is None)
        if (eligibility["ok"] and eligibility.get("needsApproval")) or len(genders) >= session["capacity"]:
            raise fail.conflict("Prepaid can only be used when a lesson is available to book.", {"reason": "prepaid_not_eligible"})
    if ask.waitlist_only or len(genders) >= session["capacity"]:
        if by_provider:
            raise fail.conflict("This session is full. Raise its capacity first.")
        await place_waitlisted(t, session, player, booking_id, lite, method)
    elif eligibility["ok"] and eligibility.get("needsApproval") and not by_provider:
        await place_requested(t, session, player, booking_id, method, eligibility)
        offers = import_module("app.domains.bookings.service.request_offers")
        snapshot = getattr(offers, "snapshot_request", None)
        if snapshot is not None:
            await snapshot(t, booking_id)
        await announce_join(t, booking_id)
    else:
        payment_id = await place_seated(t, ask, booking_id, lite, prepaid)
    booking = await get_booking(t, booking_id)
    assert booking is not None
    return {"booking": booking, "paymentId": payment_id, "message": outcome_message(booking["status"], session, payment_id, choice_of(booking))}


async def approve_request(t: Db, provider_id: str, booking_id: str, version: str | None = None, allow_over_limit: bool = False) -> Booking:
    locked = await lock_booking(t, booking_id, provider_id)
    session: SessionView = locked["session"]
    booking: Booking = locked["booking"]
    if booking["status"] != "requested":
        raise fail.conflict("This request was already handled.")
    if session["status"] != "scheduled":
        raise fail.conflict("This session was cancelled.", {"reason": "session_cancelled"})
    from app.domains.bookings.service.request_cards import read_join_card

    if (card := await read_join_card(t, booking_id, "coach"))["changed"]:
        raise fail.conflict("The class changed after the player asked.", {"reason": "request_changed"})
    if not card["verified"]:
        raise fail.conflict("We didn’t record what the player saw. Ask them to ask again.", {"reason": "not_verified"})
    if await one_on_one_clash(t, session):
        raise fail.conflict("You already have a booked session at that time.")
    taken = len(await seat_genders(t, session["id"]))
    if version is not None:
        from app.domains.bookings.service import request_versions as versions

        parsed = versions.parse(version)
        if parsed is None or parsed.get("sid") != session["id"] or parsed.get("seats") != taken or parsed.get("capacity") != session["capacity"]:
            raise fail.conflict(
                "Who is on this class changed.",
                {"reason": "players_changed", "wouldMake": taken + 1, "priceCents": session["priceCents"]},
            )
    if taken >= session["capacity"] and not allow_over_limit:
        raise fail.conflict(
            f"{session['title']} is full ({taken} of {session['capacity']}).",
            {"reason": "class_full", "wouldMake": taken + 1, "priceCents": session["priceCents"]},
        )
    maximum = admit_max(session["kind"])
    if taken >= session["capacity"] and taken + 1 > maximum:
        raise fail.conflict(
            "A private lesson is for one player." if maximum == 1 else f"This kind of lesson is up to {maximum} players.", {"reason": "capacity_max"}
        )
    allocation: Allocation = {
        "status": "confirmed",
        "paymentStatus": "none" if session["priceCents"] <= 0 else "due",
        "packagePurchaseId": None,
        "expiresAt": None,
        "checkout": None,
    }
    way = await let_in(t, session, booking)
    await apply_allocation(t, booking["id"], session, booking["bookedByUserId"], allocation)
    await post_confirm_update_or_system(t, [booking_lite(booking)], dict(session), "coach")
    coach = first_name(session["providerName"])
    window = rule_from(booking, session)["cancelWindowHours"]
    due = due_day(pay_deadline(session, window, way), clock.business_now(), session["timezone"])
    pay_by = format_date_time(due, session["timezone"], {"hour": None, "minute": None})
    pay_by_amount = text.fill(ADMIT_COPY["payBy"], amount=format_money(booking["priceCents"]), when=pay_by)
    body = f"{when(session)}. {text.fill(ADMIT_COPY['letIn'], coach=coach)}{f' {pay_by_amount}' if allocation['paymentStatus'] == 'due' else ''}"
    await notify_booker(t, dict(booking), "booking.approved", f"Approved for {session['title']}", body)
    updated = await get_booking(t, booking["id"])
    assert updated is not None
    return updated


async def accept_invite(t: Db, booking_id: str, method: Literal["card", "venmo", "zelle", "cash"] | None = None, quiet: bool = False) -> AcceptInvite:
    locked = await lock_booking(t, booking_id)
    booking: Booking = locked["booking"]
    session: SessionView = at_invited_price(locked["session"], booking)
    if booking["status"] != "invited" or not place_runs(booking):
        await refuse_dead_invite(t, booking, session)
    if session["offeringStatus"] != "active":
        raise fail.conflict(INVITE_COPY["seriesStopped"], {"reason": "series_stopped"})
    assert_not_started(session)
    picked = choose_for_invite(session, method)
    if booking["priceCents"] > 0 and session["priceCents"] == 0:
        await t.query(repo.ACCEPT_FREE_NOW, [booking["id"]])
    if picked["payMethod"] == "card" and picked["cardTiming"] != "after_session" and await is_weekly(t, booking["offeringId"]):
        choice: PayChoice = {"payMethod": picked["payMethod"], "cardTiming": "day_before"}
    else:
        choice = picked
    await set_choice(t, booking["id"], choice)
    if booking["playerId"]:
        await add_client(t, session["providerId"], booking["playerId"], "booking")
    if not await room_beside(t, session, [booking], running=True):
        effects = no_effects()
        if booking["paymentStatus"] == "charging":
            await cancel_pending_charges(t, booking["id"])
        effects["checkouts"] = await cancel_pending_checkouts(t, booking["id"])
        card = await booking_card_cents(t, booking["id"])
        if card > 0:
            await refund_booking_up_to(t, booking["id"], card, effects, True)
        await t.query(repo.ACCEPT_WAITLIST_UPDATE, [booking["id"], booking["paymentStatus"] == "paid" and card > 0])
        pos = (await t.query(repo.ACCEPT_WAITLIST_POS, [session["id"], booking["id"]]))[0]["pos"]
        await post_waitlist_update(t, booking_lite(booking), dict(session), pos)
        await notify_provider(
            t,
            session,
            "booking.waitlisted",
            text.fill(ADMIT_COPY["waitingNotice"], name=booking["playerName"], what=f"{session['title']} · {when(session)}"),
            "",
            f"booking.waitlisted:{booking['id']}",
        )
        updated = await get_booking(t, booking["id"])
        assert updated is not None
        await close_invite_request(t, booking["id"], "accepted")
        return {"booking": updated, "needsPayment": False, "session": session, "effects": effects, "filledUp": {"position": pos}}
    allocation = await decide_allocation(t, session, choice, booking["bookedByUserId"], "invited")
    if allocation["status"] == "invited":
        allocation["expiresAt"] = booking["offerExpiresAt"] if booking["offerExpiresAt"] is not None else invite_expiry(session)
    await apply_allocation(t, booking["id"], session, booking["bookedByUserId"], allocation)
    if allocation["status"] == "confirmed":
        await t.query(repo.ACCEPT_MOVE_ANSWERED, [booking["id"]])
        if not quiet:
            notice = await confirmed_notice(t, booking, session)
            await notify_provider(t, session, "booking.new", notice["title"], notice["body"])
    if allocation["status"] == "confirmed":
        await mark_invite_notices_done(t, booking)
        await post_confirm_update_or_system(t, [booking_lite(booking)], dict(session), "family")
    updated = await get_booking(t, booking["id"])
    assert updated is not None
    await close_invite_request(t, booking["id"], "accepted")
    return {"booking": updated, "needsPayment": allocation["status"] != "confirmed", "session": session, "effects": no_effects(), "filledUp": None}


async def confirm_repeat(t: Db, booking: Booking, session: SessionView, payment_id: str, confirmed: list[SessionView]) -> Effects:
    per_lesson = is_per_lesson(dict(session))
    if per_lesson:
        siblings = [
            b for b in await repeat_card_bookings(t, booking["id"]) if b["id"] != booking["id"] and b["status"] not in ("waitlisted", "requested", "offered")
        ]
    else:
        siblings = await t.query(repo.CONFIRM_REPEAT_SIBLINGS, [booking["bookedByUserId"], booking["offeringId"], booking["id"]])
    confirmed_ids = [booking["id"]]
    skipped: list[str] = []
    for sibling in siblings:
        other = await lock_session(t, sibling["sessionId"])
        ahead = other["status"] == "scheduled" and clock.ms(as_dt(other["startsAt"])) > clock.ms(clock.business_now())
        if sibling["status"] == "held" and ahead and await place_kept(t, other, await require_booking(t, sibling["id"])):
            await t.query(repo.CONFIRM_REPEAT_UPDATE, [sibling["id"]])
            await record_booking_first_join(t, sibling["id"], sibling["status"])
            confirmed.append(other)
            confirmed_ids.append(sibling["id"])
        else:
            skipped.append(format_date_time(other["startsAt"], other["timezone"], {"weekday": None, "hour": None, "minute": None}))
    if skipped:
        total = len(siblings) + 1
        await notify_booker(
            t,
            dict(booking),
            "booking.partly_confirmed",
            f"{total - len(skipped)} of {total} lessons confirmed",
            f"{', '.join(skipped)} couldn’t be confirmed; ask {first_name(session['providerName'])}.",
            f"booking.partly_confirmed:{payment_id}",
        )
    booking_ids = confirmed_ids if per_lesson else [booking["id"], *[x["id"] for x in siblings]]
    await post_confirm_update_or_system_for_ids(t, booking_ids, "family")
    return {**no_effects(), "dayBeforeBookingIds": booking_ids}


async def tell_booked(t: Db, session: SessionView, bookings: list[Booking]) -> None:
    await post_confirm_update_or_system(t, [booking_lite(b) for b in bookings], dict(session), "family")
    names = name_list([first_name(b["playerName"]) for b in bookings])
    payer_row = await maybe_one(t, booking_repo.USER_NAME_BY_ID, [bookings[0]["bookedByUserId"]])
    payer = payer_row["name"] if payer_row else ""
    order_ref = bookings[0].get("orderId") if bookings[0].get("orderId") is not None else "null"
    await notify_booker(
        t,
        dict(bookings[0]),
        "booking.confirmed",
        text.fill(ORDER_COPY["bookedTitle"], title=session["title"]),
        text.fill(ORDER_COPY["bookedBody"], players=names, when=f"{when(session)}{f' at {session["locationName"]}' if session['locationName'] else ''}"),
        f"order.booked:{order_ref}",
    )
    await notify_provider(
        t,
        session,
        "booking.new",
        text.fill(ORDER_COPY["coachBookedTitle"], players=names),
        text.fill(ORDER_COPY["coachBookedBody"], title=session["title"], when=when(session), payer=payer),
        f"order.booked.coach:{order_ref}",
    )


async def add_player_to_sessions(
    db: Db,
    first: SessionView,
    player: Player,
    other_id: str,
    session_id: str,
    all_future: bool | None,
    version: str | None = None,
    allow_over_limit: bool = False,
) -> AddPlayersResult:
    if all_future:
        rows = await db.query(commands_repo.OWN_SESSIONS, [first.get("offeringId"), first.get("startsAt")])
        session_ids = [r["id"] for r in rows]
    else:
        session_ids = [session_id]
    results: list[AddedSession] = []
    quiet = len(session_ids) > 1
    for sid in session_ids:
        try:
            async with tx() as t:
                session = await lock_session(t, sid)
                settled = await admit_existing_waiter(t, session, player, version, allow_over_limit, all_future)
                if settled is not None:
                    results.append(settled)
                    continue
                placed = await place_booking(
                    t,
                    ask=SeatAsk(session=session, player=player, booked_by_user_id=other_id, by_provider=True, quiet=quiet),
                    use_credit=True,
                )
                await add_client(t, session.get("providerId", ""), player.get("id", ""), "booking")
                results.append(
                    {
                        "sessionId": sid,
                        "status": placed["booking"].get("status"),
                        "bookingId": placed["booking"].get("id"),
                        "startsAt": clock.iso(session["startsAt"]),
                        "priceCents": session.get("priceCents"),
                    }
                )
        except Exception as error:
            if not all_future and isinstance(error, AppError) and (error.details or {}).get("reason") in ("class_full", "players_changed"):
                raise
            reason = str(error) or "Could not add"
            session = await require_session(db, sid)
            day = format_date_time(session["startsAt"], session.get("timezone", ""), {"weekday": None, "hour": None, "minute": None})
            why = "that lesson is full" if re.search("full", reason, re.IGNORECASE) else re.sub(r"\.$", "", reason)
            why = why[:1].lower() + why[1:] if why else why
            results.append({"sessionId": sid, "status": "skipped", "reason": reason, "message": f"{player.get('displayName')} wasn’t added to {day}: {why}."})
    added = sum(1 for r in results if r.get("status") not in ("skipped", "waitlisted"))
    if quiet and added:
        await notify_added_series(db, first, player, [r for r in results if r.get("bookingId")])
    skipped = [m for r in results if (m := r.get("message")) is not None]
    invited = any(r.get("status") == "invited" for r in results)
    if player.get("guardianUserId"):
        grow = await maybe_one(db, commands_repo.CONFIRM_BY_GUARDIAN, [player.get("guardianUserId")])
        confirmer = (grow or {}).get("name") or player.get("displayName", "")
    else:
        confirmer = first_name(player.get("displayName", ""))
    if not added:
        head = None
    elif all_future and added > 1:
        head = text.fill(TOLD_COPY["addedTo"], name=player.get("displayName", ""), n=str(added), lessons="lessons")
    else:
        one = next(r for r in results if r.get("status") not in ("skipped", "waitlisted"))
        at = one.get("startsAt") or first["startsAt"]
        day = format_date_time(at, first["timezone"], {"hour": None, "minute": None})
        time = format_time(at, first["timezone"]).replace(":00 ", " ", 1)
        head = text.fill(TOLD_COPY["added"], name=player.get("displayName", ""), when=f"{day} at {time}")
    message = " ".join([m for m in [head, text.fill(TOLD_COPY["needsConfirm"], who=confirmer) if added and invited else None, *skipped] if m])
    return {"added": added, "results": results, "message": message}
