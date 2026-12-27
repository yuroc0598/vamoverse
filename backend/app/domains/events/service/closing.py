from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.domains.events.repo import withdrawals as repo
from app.domains.events.service.registration_records import notify_booker
from app.domains.todo.service.offer_endings import write_offer_ended
from app.shared.events_format import no_days_text

if TYPE_CHECKING:
    from app.domains.events.types import EventRow


async def close_unbooked_without_days(t: Db, event: EventRow) -> int:
    waiting = 0
    for reg in await t.query(repo.UNBOOKED_WITHOUT_DAYS, [event["id"]]):
        if reg["status"] == "offered":
            await write_offer_ended(t, "cancelled", registration_id=reg["id"])
        await t.query(repo.CLOSE_UNBOOKED, [reg["id"]])
        if reg["status"] == "waitlisted":
            waiting += 1
            body = f"{no_days_text(event['title'])} {reg['playerName']} was on the waitlist. Nothing was charged."
            await notify_booker(t, reg, "event.cancelled", f"Cancelled: {event['title']}", body, f"event.no_days:{reg['id']}")
    return waiting
