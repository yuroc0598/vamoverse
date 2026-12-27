from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.domains.accounts.service.first_join import record_booking_first_join
from app.domains.bookings.repo import requests as repo
from app.domains.bookings.service.booking_updates import post_confirm_update_or_system
from app.domains.bookings.service.records import booking_lite, get_booking, notify_booker, when

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking
    from app.domains.schedule.types import SessionView


async def confirm_take(t: Db, booking: Booking, session: SessionView, booking_id: str, payment_status: str | None) -> Booking:
    if payment_status is not None:
        await t.query(repo.OFFER_TAKE_CONFIRM, [booking_id, payment_status])
    await record_booking_first_join(t, booking_id, booking["status"])
    await post_confirm_update_or_system(t, [booking_lite(booking)], dict(session), "family")
    await notify_booker(
        t,
        dict(booking),
        "booking.confirmed",
        f"You’re booked: {session['title']}",
        f"{when(session)}{f' at {session["locationName"]}' if session['locationName'] else ''}.",
        f"booking.confirmed:{booking['id']}",
    )
    updated = await get_booking(t, booking_id)
    assert updated is not None
    from app.domains.todo.service.offer_endings import write_offer_ended

    await write_offer_ended(t, "took", booking_id=booking_id)
    return updated
