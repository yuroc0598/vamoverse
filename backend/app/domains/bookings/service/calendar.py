from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import db
from app.domains.bookings.repo import calendar as repo
from app.domains.bookings.service import links

if TYPE_CHECKING:
    from app.domains.bookings.types import CalendarEntry


async def series_calendar(booking: Mapping[str, Any]) -> list[CalendarEntry]:
    if booking.get("status") != "confirmed" or not booking.get("playerId"):
        return []
    rows = await db.query(repo.SERIES_ROWS, [booking.get("offeringId"), booking.get("playerId"), clock.business_now()])
    if len(rows) <= 1:
        return []
    found = await db.query(repo.SERIES_SESSIONS, [[r["sessionId"] for r in rows]])
    by_id = {s["id"]: s for s in found}
    return [{"session": by_id[r["sessionId"]], "uid": r["id"], "url": links.booking_url(r["id"])} for r in rows]
