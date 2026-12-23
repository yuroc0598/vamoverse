from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, tx
from app.core.errors import fail
from app.domains.accounts.service.players import get_player
from app.domains.app_info.flags import report_v3_enabled
from app.domains.bookings.repo import commands as commands_repo
from app.domains.bookings.service import records
from app.domains.bookings.service.access import require_level, require_player_side
from app.domains.bookings.service.checkout import booking_checkout_url
from app.domains.bookings.service.invites import decline_invite, decline_invite_series
from app.domains.bookings.service.placing import accept_invite
from app.domains.bookings.service.records import add_effects, no_effects
from app.domains.bookings.service.series_span import confirmed_many_text, paying_text
from app.domains.bookings.service.settling import charge_day_before
from app.domains.coaches.service.setup import require_can_take_bookings
from app.domains.payments.service.core import expire_checkouts
from app.domains.settlement.service.settlement import run_effects
from app.domains.students.service.blocks import provider_display_name, provider_user_id, require_not_blocked, require_pair_bookable
from app.shared import time
from app.shared.types import PayMethod

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import Booking, FilledInvite, InviteAccepted
    from app.domains.schedule.types import SessionView


async def accept_invites(db: Db, actor: Actor, booking_id: str, link: str | None, all_in_series: bool | None, method: PayMethod | None) -> InviteAccepted:
    booking = await require_player_side(db, actor, booking_id, link, "accept")
    player_id = booking.get("playerId")
    if player_id:
        player_row = await get_player(db, player_id)
        if player_row is None:
            raise fail.forbidden(
                "Add a rating or level to this player’s profile first.",
                {"reason": "rating_or_tier_missing", "playerId": player_id},
            )
        require_level(player_row)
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
        checkout: str | None = None
        done: list[SessionView] = []
        done_ids: list[str] = []
        filled: list[FilledInvite] = []
        fx = no_effects()
        for bid in ids:
            result = await accept_invite(t, bid, method)
            add_effects(fx, result["effects"])
            if result["booking"]["status"] == "confirmed":
                done.append(result["session"])
                done_ids.append(bid)
            elif not checkout and result["needsPayment"]:
                checkout = bid
            elif result["filledUp"]:
                filled.append({"id": bid, "position": result["filledUp"]["position"]})
        if series and done:
            tz = done[0]["timezone"]
            paying = paying_text(await records.require_booking(t, ids[0]), done[0].get("cancelWindowHours", 24))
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


async def decline_invite_request(db: Db, actor: Actor, booking_id: str, link: str | None, all_in_series: bool | None) -> Booking:
    await require_player_side(db, actor, booking_id, link, "decline")
    async with tx() as t:
        if all_in_series:
            outcome = await decline_invite_series(t, booking_id)
        else:
            outcome = await decline_invite(t, booking_id)
    await expire_checkouts(outcome.get("pages", []))
    return outcome["booking"]
