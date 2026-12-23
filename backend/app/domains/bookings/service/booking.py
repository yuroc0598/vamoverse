from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core.db import Db, tx
from app.domains.accounts.service.players import require_managed_player
from app.domains.app_info.flags import report_v3_enabled
from app.domains.bookings.service import checkout as checkout_svc
from app.domains.bookings.service import family as family_svc
from app.domains.bookings.service import links, records
from app.domains.bookings.service import placing as placing_svc
from app.domains.bookings.service import prepaid as prepaid_svc
from app.domains.bookings.service.access import assert_can_see, require_level
from app.domains.bookings.types import FamilyBooking, SeatAsk
from app.domains.coaches.service.setup import require_can_take_bookings
from app.domains.schedule.service.sessions import require_session
from app.domains.students.service.blocks import provider_display_name, provider_user_id, require_not_blocked, require_pair_bookable

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.schemas import NewBooking
    from app.domains.bookings.types import FamilyBooked


def event_name(given: dict[str, Any]) -> str:
    if given.get("playerIds"):
        return "booking.created"
    if given.get("requestPlayerIds"):
        return "booking.requested"
    return "booking.waitlisted" if given.get("waitlistPlayerIds") else "booking.created"


async def book(db: Db, actor: Actor, wish: NewBooking, key: str) -> FamilyBooked:
    given_ids = wish.player_ids if wish.player_ids is not None else []
    if wish.player_ids is None and not wish.waitlist_player_ids and not wish.request_player_ids:
        given_ids = [actor.get("playerId")]
    ids = [*dict.fromkeys(given_ids)]
    players = [await require_managed_player(db, actor, pid) for pid in ids]
    waitlist = [await require_managed_player(db, actor, pid) for pid in dict.fromkeys(wish.waitlist_player_ids)]
    request = [await require_managed_player(db, actor, pid) for pid in dict.fromkeys(wish.request_player_ids)]
    for p in [*players, *waitlist, *request]:
        require_level(p)
    target = await require_session(db, wish.session_id)
    provider_id = target.get("providerId", "")
    if report_v3_enabled():
        await require_pair_bookable(db, actor.get("userId", ""), await provider_user_id(db, provider_id), await provider_display_name(db, provider_id))
    await require_not_blocked(db, provider_id, actor.get("userId", ""))
    await require_can_take_bookings(db, provider_id, target.get("priceCents", 0))
    use_credit = (
        wish.use_credit and target.get("priceCents", 0) > 0 and (not wish.method or await prepaid_svc.prepaid_balance(db, actor.get("userId", ""), target) > 0)
    )
    if use_credit:
        prepaid_svc.require_prepaid_choice(target, wish.method, len(players) == 1 and not waitlist and not request and not wish.repeat)
    if len(players) > 1 or waitlist or request or wish.repeat:
        return await family_svc.book_family(
            db,
            actor,
            FamilyBooking(
                session_id=wish.session_id,
                players=players,
                waitlist=waitlist,
                request=request,
                method=wish.method,
                request_id=key,
                until_date=wish.repeat.until_date if wish.repeat else None,
                can_see=lambda t, session: assert_can_see(t, session, actor),
            ),
        )
    async with tx() as t:
        session = await records.lock_session(t, wish.session_id)
        await assert_can_see(t, session, actor)
        placed = await placing_svc.place_booking(
            t,
            ask=SeatAsk(session=session, player=players[0], booked_by_user_id=actor.get("userId", ""), method=wish.method),
            use_credit=use_credit,
        )
    checkout_url = await checkout_svc.booking_checkout_url(db, placed["booking"]["id"]) if placed.get("paymentId") else None
    status = placed["booking"].get("status")
    return {
        "order": None,
        "booking": placed["booking"],
        "bookings": [placed["booking"]],
        "checkoutBookingIds": [placed["booking"]["id"]] if placed.get("paymentId") else [],
        "waitlisted": [placed["booking"]] if status == "waitlisted" else [],
        "requested": [placed["booking"]] if status == "requested" else [],
        "message": placed["message"],
        "checkoutUrl": checkout_url,
        "manageUrl": links.booking_path(placed["booking"]["id"]),
    }
