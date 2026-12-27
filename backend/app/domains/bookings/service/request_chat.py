from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import maybe_one, tx
from app.core.errors import fail
from app.domains.bookings.repo import request_chat as repo
from app.domains.bookings.service import records
from app.domains.chat.service import threads
from app.domains.connections.service import connections
from app.domains.students.service import blocks
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor


def _no_adult() -> Exception:
    return fail.conflict(MESSAGE_COPY["noReachableAdult"], {"reason": "no_reachable_adult"})


async def start_for_booking(actor: Actor, booking_id: str) -> str:
    provider_id = actor.get("providerId")
    user_id = actor.get("userId")
    if not provider_id:
        raise fail.forbidden()
    async with tx() as t:
        locked = await records.lock_booking(t, booking_id, provider_id)
        booking = locked["booking"]
        session = locked["session"]
        if (
            booking.get("providerId") != provider_id
            or session.get("providerId") != provider_id
            or session.get("providerUserId") != user_id
            or booking.get("offeringId") != session.get("offeringId")
        ):
            raise fail.not_found("Request")
        if (
            booking.get("status") != "requested"
            or session.get("status") != "scheduled"
            or session.get("offeringStatus") != "active"
            or clock.ms(session["startsAt"]) <= clock.ms(clock.business_now())
        ):
            raise fail.conflict(MESSAGE_COPY["requestNotPending"], {"reason": "request_not_pending"})
        if session.get("kind") != "hitting" or (booking.get("priceCents") or 0) <= 0 or (session.get("priceCents") or 0) <= 0:
            raise fail.bad_request(MESSAGE_COPY["requestNotHitting"], {"reason": "not_a_hitting_request"})
        provider = await maybe_one(t, repo.PROVIDER_OFFERS_HITTING, [provider_id, user_id])
        if not provider:
            raise fail.forbidden()
        if booking.get("bookedByUserId") == user_id:
            raise _no_adult()
        adult = await maybe_one(t, repo.REACHABLE_ADULT, [booking.get("bookedByUserId"), booking.get("playerId"), provider_id])
        if not adult:
            raise _no_adult()
        if await blocks.either_blocked(t, user_id, adult["id"]):
            raise fail.forbidden(MESSAGE_COPY["pairBlocked"], {"reason": "blocked_pair"})
        if not await connections.is_connected(t, user_id, adult["id"]):
            raise _no_adult()
        thread_id = await threads.direct_thread(t, provider_id, adult["id"])
        if thread_id is None:
            raise _no_adult()
        return thread_id
