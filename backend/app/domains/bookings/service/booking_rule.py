from __future__ import annotations

from typing import TYPE_CHECKING, TypedDict

from app.core.db import Db, maybe_one
from app.domains.bookings.repo import booking_rule as repo

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking
    from app.domains.schedule.types import SessionView


class BookingRule(TypedDict):
    cancelWindowHours: int
    lateCancelFeePct: int
    noShowFeePct: int


async def booking_rule(t: Db, booking_id: str) -> BookingRule:
    row = await maybe_one(t, repo.BOOKING_RULE_SQL, [booking_id])
    assert row is not None
    return {"cancelWindowHours": row["cancelWindowHours"], "lateCancelFeePct": row["lateCancelFeePct"], "noShowFeePct": row["noShowFeePct"]}


def rule_from(booking: Booking, session: SessionView) -> BookingRule:
    window = booking.get("ruleCancelWindowHours")
    late = booking.get("ruleLateCancelFeePct")
    noshow = booking.get("ruleNoShowFeePct")
    return {
        "cancelWindowHours": window if window is not None else int(session.get("cancelWindowHours", 0)),
        "lateCancelFeePct": late if late is not None else int(session.get("lateCancelFeePct", 0)),
        "noShowFeePct": noshow if noshow is not None else int(session.get("noShowFeePct", 0)),
    }
