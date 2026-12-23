from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, maybe_one
from app.domains.bookings.repo import repeat_card as repo

if TYPE_CHECKING:
    from app.domains.bookings.types import RepeatCardBooking, RepeatCardCheckout


async def repeat_card_bookings(db: Db, booking_id: str) -> list[RepeatCardBooking]:
    return await db.query(repo.bookings_sql(), [booking_id])


async def repeat_card_checkout(db: Db, booking_id: str) -> RepeatCardCheckout | None:
    return await maybe_one(db, repo.checkout_sql(), [booking_id, clock.business_now()])
