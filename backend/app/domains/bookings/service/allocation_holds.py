from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core.db import Db, tx
from app.core.errors import fail
from app.core.isolate import for_each_isolated
from app.domains.bookings.repo import allocation as repo
from app.domains.bookings.repo import blocks as blocks_repo
from app.domains.bookings.service.allocation import offer_expiry, promote_waitlist
from app.domains.bookings.service.records import (
    get_booking,
    invite_expiry,
    lock_booking,
    lock_own_booking,
    lock_session,
    no_effects,
    notify_booker,
    notify_provider,
)
from app.domains.bookings.service.settling import cancel_pending_checkouts
from app.domains.payments.service.core import expire_checkouts
from app.domains.schedule.service.sessions import require_session
from app.shared.time import format_date_time
from app.shared.wording import HOLD_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking
    from app.domains.schedule.types import SessionView
    from app.domains.settlement.types import Effects


async def refresh_offer_deadlines(t: Db, session: SessionView) -> None:
    await t.query(repo.REFRESH_INVITED, [session["id"], invite_expiry(session)])
    await t.query(repo.REFRESH_OFFERED, [session["id"], offer_expiry(session)])


async def decline_request(t: Db, provider_id: str, booking_id: str) -> Booking:
    booking = await lock_own_booking(t, provider_id, booking_id)
    if booking["status"] != "requested":
        raise fail.conflict("This request was already handled.")
    session = await require_session(t, booking["sessionId"])
    await t.query(repo.DECLINE_UPDATE, [booking_id])
    await notify_booker(
        t,
        dict(booking),
        "booking.declined",
        f"Not this time: {session['title']}",
        f"{session['providerName']} suggests a different session for you. Check their page for other times.",
    )
    updated = await get_booking(t, booking_id)
    assert updated is not None
    return updated


async def let_go_held_booking(t: Db, user_id: str, booking_id: str) -> Effects:
    locked = await lock_booking(t, booking_id)
    session: SessionView = locked["session"]
    booking: Booking = locked["booking"]
    if booking["bookedByUserId"] != user_id:
        raise fail.not_found("Booking")
    if booking["status"] != "held":
        raise fail.conflict(HOLD_COPY["notHeld"], {"reason": "not_held"})
    released = await t.query(repo.LET_GO_EXPIRE, [booking["id"], booking.get("orderId")])
    effects: Effects = {**no_effects(), "checkouts": []}
    for r in released:
        effects["checkouts"].extend(await cancel_pending_checkouts(t, r["id"]))
    await promote_waitlist(t, session)
    return effects


async def expire_holds(db: Db) -> int:
    expired = await db.query(repo.EXPIRE_SELECT)
    status_before = {r["id"]: r["status"] for r in expired}
    expires_before = {r["id"]: r["offerExpiresAt"] for r in expired}
    pages: list[str] = []

    async def run(row: dict[str, Any]) -> None:
        async with tx() as t:
            session = await lock_session(t, row["sessionId"])
            updated = await t.query(repo.EXPIRE_UPDATE, [row["id"]])
            if not updated:
                return
            if status_before.get(row["id"]) == "invited":
                await t.query(blocks_repo.END_INVITE_REQUEST, [row["id"], "ended"])
            pages.extend(await cancel_pending_checkouts(t, row["id"]))
            siblings = await t.query(repo.EXPIRE_SIBLINGS, [updated[0]["orderId"]]) if updated[0]["orderId"] else []
            for sibling in siblings:
                pages.extend(await cancel_pending_checkouts(t, sibling["id"]))
            await notify_booker(
                t,
                updated[0],
                "booking.expired",
                f"Spot released: {session['title']}",
                "The time to confirm ran out, so the spot went to the next player. Book again any time.",
                f"order.expired:{updated[0]['orderId']}" if updated[0]["orderId"] else None,
            )
            if status_before.get(row["id"]) == "invited":
                from app.domains.todo.service.invite_endings import write_invite_ended

                await write_invite_ended(t, "expire", booking_id=row["id"])
                date = format_date_time(session["startsAt"], session["timezone"], {"hour": None, "minute": None})
                await notify_provider(
                    t,
                    session,
                    "booking.unconfirmed",
                    f"{updated[0]['playerName']} didn’t confirm",
                    f"{updated[0]['playerName']} didn’t confirm {session['title']} on {date}, so the spot is open again.",
                    f"booking.unconfirmed:{row['id']}",
                )
            if status_before.get(row["id"]) == "offered":
                from app.domains.todo.service.offer_endings import write_offer_ended

                await write_offer_ended(t, "expired", booking_id=row["id"], ended_at=expires_before.get(row["id"]))
            await promote_waitlist(t, session)

    await for_each_isolated(expired, "bookings.expire_failed", lambda row: row["id"], run)
    await expire_checkouts(pages)
    return len(expired)
