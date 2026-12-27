from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, tx
from app.domains.bookings.service.access import require_player_side
from app.domains.bookings.service.allocation import use_prepaid_on_booking
from app.domains.bookings.service.queries import get_booking_detail
from app.domains.bookings.service.settling import close_card_pages
from app.domains.payments.service.core import expire_checkouts
from app.domains.students.service.blocks import require_not_blocked

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import BookingDetail


async def use_prepaid(db: Db, actor: Actor, booking_id: str, link: str | None) -> BookingDetail:
    booking = await require_player_side(db, actor, booking_id, link, "pay")
    await require_not_blocked(db, booking.get("providerId", ""), actor.get("userId", ""))
    async with tx() as t:
        pages = await close_card_pages(t, booking_id)
        await use_prepaid_on_booking(t, booking_id, actor.get("userId", ""))
    await expire_checkouts(pages)
    return await get_booking_detail(db, actor, booking_id, link)
