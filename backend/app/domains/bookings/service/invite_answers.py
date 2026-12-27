from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, tx
from app.core.errors import AppError, fail
from app.domains.accounts.service.first_join import record_booking_first_join
from app.domains.accounts.service.players import get_player
from app.domains.app_info.flags import report_v3_enabled
from app.domains.bookings.repo import allocation as allocation_repo
from app.domains.bookings.repo import commands as commands_repo
from app.domains.bookings.repo import placing as placing_repo
from app.domains.bookings.service import records
from app.domains.bookings.service import sent as sent_svc
from app.domains.bookings.service.access import require_level, require_player_side
from app.domains.bookings.service.blocks import close_invite_request
from app.domains.bookings.service.booking_rule import rule_from
from app.domains.bookings.service.booking_updates import post_confirm_update_or_system
from app.domains.bookings.service.checkout import booking_checkout_url
from app.domains.bookings.service.invites import confirmed_notice, decline_invite, decline_invite_series, mark_invite_notices_done, refuse_dead_invite
from app.domains.bookings.service.placing import accept_invite
from app.domains.bookings.service.prepaid import prepaid_payment_block, take_prepaid_lesson
from app.domains.bookings.service.records import add_effects, no_effects
from app.domains.bookings.service.running_place import place_runs, room_beside
from app.domains.bookings.service.seating import at_invited_price, choose_for_invite
from app.domains.bookings.service.series_span import confirmed_many_text, paying_text
from app.domains.bookings.service.settling import cancel_pending_checkouts, charge_day_before
from app.domains.chat.service.invite_lines import post_invite_declined_line
from app.domains.coaches.service.setup import require_can_take_bookings
from app.domains.payments.service.core import expire_checkouts
from app.domains.payments.service.purposes import freeze_payment_purpose
from app.domains.settlement.service.settlement import run_effects
from app.domains.students.service.blocks import provider_display_name, provider_user_id, require_not_blocked, require_pair_bookable
from app.domains.students.service.joining import add_client
from app.shared import time
from app.shared.pay_methods import collection_of
from app.shared.types import PayMethod
from app.shared.wording import INVITE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import AcceptInvite, Booking, FilledInvite, InviteAccepted
    from app.domains.schedule.types import SessionView


async def _series_paying(t: Db, booking_id: str, session: SessionView) -> str:
    first = await records.require_booking(t, booking_id)
    return paying_text(first, rule_from(first, session)["cancelWindowHours"])


async def _notify_series_confirmed(t: Db, booking: Booking, first_id: str, done: list[SessionView]) -> None:
    tz = done[0]["timezone"]
    paying = await _series_paying(t, first_id, done[0])
    await records.notify_provider(
        t,
        done[0],
        "booking.new",
        f"{booking.get('playerName')} confirmed"
        if len(done) == 1
        else confirmed_many_text(booking.get("playerName", ""), done[0].get("kind", "private"), done, tz, paying),
        f"{done[0].get('title')}, {time.format_date_time(done[0].get('startsAt'), tz)}{f' · {paying}' if paying else ''}."
        if len(done) == 1
        else done[0].get("title"),
    )


async def _require_player_ready(db: Db, booking: Booking) -> None:
    player_id = booking.get("playerId")
    if not player_id:
        return
    player_row = await get_player(db, player_id)
    if player_row is None:
        raise fail.forbidden(
            "Add a rating or level to this player’s profile first.",
            {"reason": "rating_or_tier_missing", "playerId": player_id},
        )
    require_level(player_row)


async def _answer_one(t: Db, bid: str, method: PayMethod | None, sent: bool | None, use_credit: bool, quiet: bool = False) -> AcceptInvite | None:
    locked = await records.lock_booking(t, bid)
    invited = locked["booking"]
    invite_session = at_invited_price(locked["session"], invited)
    if (
        invited["status"] == "invited"
        and invited["offerExpiresAt"] is not None
        and clock.ms(records.as_dt(invited["offerExpiresAt"])) <= clock.ms(clock.business_now())
    ):
        raise fail.conflict(INVITE_COPY["expiredInvite"], {"reason": "offer_expired", "bookingId": bid})
    if use_credit and invite_session["priceCents"] > 0:
        return await _answer_credit(t, bid, quiet)
    if invited["status"] != "invited" or not place_runs(invited):
        await refuse_dead_invite(t, invited, invite_session)
    choice = choose_for_invite(invite_session, method)
    if (
        not use_credit
        and sent is False
        and collection_of(pay_method=choice["payMethod"], card_timing=choice["cardTiming"]) == "direct"
        and choice["payMethod"] in ("venmo", "zelle")
    ):
        if method is not None:
            await records.set_choice(t, bid, choice)
        return None
    result = await accept_invite(t, bid, method, quiet)
    if sent is True and result["booking"]["status"] == "confirmed" and choice["payMethod"] in ("venmo", "zelle"):
        await sent_svc.mark_booking_sent(t, bid, choice["payMethod"])
        await freeze_payment_purpose(t, booking_id=bid)
    return result


async def _answer_credit(t: Db, bid: str, quiet: bool = False) -> AcceptInvite:
    locked = await records.lock_booking(t, bid)
    booking: Booking = locked["booking"]
    session: SessionView = at_invited_price(locked["session"], booking)
    if booking["status"] != "invited" or not place_runs(booking):
        await refuse_dead_invite(t, booking, session)
    if session["offeringStatus"] != "active":
        raise fail.conflict(INVITE_COPY["seriesStopped"], {"reason": "series_stopped"})
    records.assert_not_started(session)
    if not await room_beside(t, session, [booking], running=True):
        raise fail.conflict("This class is full.", {"reason": "session_full", "bookingId": bid})
    if booking.get("orderId") is not None:
        raise fail.conflict("Prepaid can only be used for one eligible lesson.", {"reason": "prepaid_not_eligible", "bookingId": bid})
    fx = no_effects()
    fx["checkouts"] = await cancel_pending_checkouts(t, bid)
    blocked = await prepaid_payment_block(t, bid)
    if blocked:
        raise fail.conflict("There’s already a payment for this lesson in progress.", {"reason": blocked})
    try:
        purchase_id = await take_prepaid_lesson(t, booking["bookedByUserId"], session)
    except AppError as error:
        if error.code == "bad_request" and (error.details or {}).get("reason") == "prepaid_not_eligible":
            raise fail.conflict(error.message, {**(error.details or {}), "bookingId": bid}) from None
        raise
    await t.query(allocation_repo.INVITE_CREDIT_CONFIRM, [bid, purchase_id])
    await record_booking_first_join(t, bid, "invited")
    if booking["playerId"]:
        await add_client(t, session["providerId"], booking["playerId"], "booking")
    await t.query(placing_repo.ACCEPT_MOVE_ANSWERED, [bid])
    if not quiet:
        notice = await confirmed_notice(t, booking, session)
        await records.notify_provider(t, session, "booking.new", notice["title"], notice["body"])
    await mark_invite_notices_done(t, booking)
    await post_confirm_update_or_system(t, [records.booking_lite(booking)], dict(session), "family")
    updated = await records.require_booking(t, bid)
    await close_invite_request(t, bid, "accepted")
    return {"booking": updated, "needsPayment": False, "session": session, "effects": fx, "filledUp": None}


async def accept_invites(
    db: Db,
    actor: Actor,
    booking_id: str,
    link: str | None,
    all_in_series: bool | None,
    method: PayMethod | None,
    sent: bool | None = None,
    use_credit: bool = False,
) -> InviteAccepted:
    booking = await require_player_side(db, actor, booking_id, link, "accept")
    await _require_player_ready(db, booking)
    if report_v3_enabled():
        await require_pair_bookable(
            db,
            booking.get("bookedByUserId", ""),
            await provider_user_id(db, booking.get("providerId", "")),
            await provider_display_name(db, booking.get("providerId", "")),
        )
    await require_not_blocked(db, booking.get("providerId", ""), booking.get("bookedByUserId", ""))
    if all_in_series:
        rows = await db.query(
            commands_repo.SERIES_TOP_PRICE,
            [booking.get("offeringId"), booking.get("playerId"), clock.business_now()],
        )
        series_price = rows[0]["top"] if rows else 0
    else:
        series_price = 0
    await require_can_take_bookings(db, booking.get("providerId", ""), max(booking.get("priceCents", 0), series_price))
    series = bool(all_in_series)
    async with tx() as t:
        await t.query(commands_repo.ADVISORY_LOCK, [booking.get("providerId")])
        if series:
            id_rows = await t.query(
                commands_repo.SERIES_INVITE_IDS,
                [booking.get("offeringId"), booking.get("playerId"), clock.business_now()],
            )
            ids = [r["id"] for r in id_rows]
        else:
            ids = [booking_id]
        if series and not ids:
            await _refuse_empty_series(t, booking_id)
        checkout: str | None = None
        done: list[SessionView] = []
        done_ids: list[str] = []
        filled: list[FilledInvite] = []
        fx = no_effects()
        for bid in ids:
            result = await _answer_one(t, bid, method, sent, use_credit, series)
            if result is None:
                continue
            add_effects(fx, result["effects"])
            if result["booking"]["status"] == "confirmed":
                done.append(result["session"])
                done_ids.append(bid)
            elif not checkout and result["needsPayment"]:
                checkout = bid
            elif result["filledUp"]:
                filled.append({"id": bid, "position": result["filledUp"]["position"]})
        if done_ids:
            from app.domains.todo.service.invite_endings import write_invite_ended

            for bid in done_ids:
                await write_invite_ended(t, "accept", booking_id=bid, sides="coach")
        if series and done:
            await _notify_series_confirmed(t, booking, ids[0], done)
    await run_effects(db, fx)
    checkout_url = await booking_checkout_url(db, checkout) if checkout else None
    if series and checkout:
        await db.query(commands_repo.ACCEPT_SERIES_CARD, [checkout])
    if done_ids:
        await run_effects(db, await charge_day_before(db, done_ids))
    if filled and not done:
        raise fail.conflict(
            "This lesson just filled up",
            {"reason": "session_full", "bookingId": filled[0]["id"], "waitlistPosition": filled[0]["position"]},
        )
    return {"confirmed": len(done), "checkoutUrl": checkout_url, "filledUp": len(filled)}


async def _refuse_empty_series(t: Db, booking_id: str) -> None:
    from app.domains.schedule.service.sessions import require_session

    tapped = await records.require_booking(t, booking_id)
    await refuse_dead_invite(t, tapped, await require_session(t, tapped["sessionId"]))


async def decline_invite_request(db: Db, actor: Actor, booking_id: str, link: str | None, all_in_series: bool | None) -> Booking:
    booking = await require_player_side(db, actor, booking_id, link, "decline")
    async with tx() as t:
        if all_in_series:
            from app.domains.bookings.repo import invites as invites_repo

            ids = [r["id"] for r in await t.query(invites_repo.SERIES_IDS, [booking.get("offeringId"), booking.get("playerId"), clock.business_now()])]
            outcome = await decline_invite_series(t, booking_id)
        else:
            ids = [booking_id]
            outcome = await decline_invite(t, booking_id)
        from app.domains.todo.service.invite_endings import write_invite_ended

        for bid in ids:
            await write_invite_ended(t, "decline", booking_id=bid, sides="coach")
        await post_invite_declined_line(t, booking_id, ids)
    await expire_checkouts(outcome.get("pages", []))
    return outcome["booking"]
