from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import tx
from app.core.errors import fail
from app.domains.bookings.repo import everyone_came as repo
from app.domains.bookings.service.attendance import mark_attendance
from app.domains.bookings.service.records import add_effects, as_dt, lock_session, no_effects
from app.shared.wording import ATTENDANCE_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import EveryoneCame
    from app.domains.events.types import EventRow


async def everyone_came_to_session(provider_id: str, session_id: str) -> EveryoneCame:
    async with tx() as t:
        session = await lock_session(t, session_id)
        if session["providerId"] != provider_id:
            raise fail.not_found("Session")
        if clock.ms(as_dt(session["startsAt"])) > clock.ms(clock.business_now()):
            raise fail.conflict(ATTENDANCE_COPY["notStarted"], {"reason": "not_started"})
        effects = no_effects()
        confirmed = await t.query(repo.SESSION_CONFIRMED, [session_id])
        for b in confirmed:
            add_effects(effects, (await mark_attendance(t, provider_id, b["id"], "attended"))["effects"])
        return {"marked": len(confirmed), "effects": effects}


async def everyone_came_to_day(event: EventRow, day_id: str, user_id: str) -> int:
    async with tx() as t:
        days = await t.query(repo.EVENT_DAY, [day_id, event["id"]])
        day = days[0] if days else None
        if day is None:
            raise fail.not_found("Day")
        if clock.ms(as_dt(day["startsAt"])) > clock.ms(clock.business_now()):
            raise fail.conflict(ATTENDANCE_COPY["notStarted"], {"reason": "not_started"})
        rows = await t.query(repo.DAY_ATTENDANCE, [event["id"], day_id, user_id])
        return len(rows)
