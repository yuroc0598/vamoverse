from __future__ import annotations

from typing import Any

from app.core import clock
from app.core import json as codec
from app.core.db import Db, maybe_one
from app.core.text import fill
from app.domains.todo.repo import todo_completion as repo
from app.shared import time as time_
from app.shared.names import first_name
from app.shared.wording import TODO_THREAD_COPY

OFFER_END_COPY = {
    "expired": "This offer expired",
    "took": "Took the spot",
    "declined": "Left the waitlist",
    "removed": "{coach} took you off the waitlist",
    "unavailable": "This offer is no longer available",
    "cancelled": "This class was cancelled",
}

OFFER_END_COMMAND = {
    "expired": "bookings.expireOffer",
    "took": "bookings.takeOffer",
    "declined": "bookings.declineOffer",
    "removed": "bookings.removeFromWaitlist",
    "unavailable": "bookings.closeOffer",
    "cancelled": "bookings.cancelOffer",
}


async def write_offer_ended(t: Db, ending: str, *, booking_id: str | None = None, registration_id: str | None = None, ended_at: Any = None) -> None:
    if registration_id is not None:
        row = await maybe_one(t, repo.OFFER_END_REG, [registration_id])
        path = f"/r/{registration_id}"
    else:
        row = await maybe_one(t, repo.OFFER_END_BOOKING, [booking_id])
        path = f"/b/{booking_id}"
    if row is None:
        return
    outcome = fill(OFFER_END_COPY[ending], coach=first_name(row.get("coachName") or "") or "your coach")
    line = {
        "item_id": f"offer:{row['id']}",
        "kind": "offer",
        "title": fill(TODO_THREAD_COPY["offer"], title=row["title"]),
        "context": time_.format_date_time(row["startsAt"], row["timezone"]) if row["startsAt"] else "",
        "detail": "",
        "path": path,
        "at": clock.iso(ended_at or (row.get("expiresAt") if ending == "expired" else None) or clock.now()),
        "outcome": outcome,
    }
    await t.query(repo.RECORD_COMPLETION, [row["bookedBy"], codec.text([line]), OFFER_END_COMMAND[ending]])
