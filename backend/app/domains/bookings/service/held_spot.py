from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import text
from app.core.db import Db
from app.domains.bookings.service.pending_checkout import saves_card
from app.domains.payments.service.holds import held_for
from app.shared.wording import HOLD_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking
    from app.domains.payments.types import HeldNotice
    from app.domains.schedule.types import SessionView


async def hold_of(db: Db, booking: Booking, session: SessionView, player_is_booker: bool | None) -> HeldNotice | None:
    if booking.get("status") != "held":
        return None
    kid = None if player_is_booker else (text.split_words(text.trim(booking.get("playerName", ""))) or [""])[0]
    return await held_for(
        db,
        "booking_id",
        booking.get("id", ""),
        booking.get("holdExpiresAt"),
        session.get("timezone", ""),
        kid,
        saves_next=saves_card([], booking),
    )


def saves(hold: HeldNotice | None) -> bool | None:
    return hold["payLabel"] == HOLD_COPY["saveCard"] if hold else None
