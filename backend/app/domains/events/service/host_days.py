from __future__ import annotations

from datetime import timedelta
from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import AppError, fail
from app.domains.calendar.repo import list as calendar_repo
from app.domains.events.service import day_plan as day_plan_svc
from app.domains.events.service import events as events_svc
from app.domains.events.service import host_access as access
from app.domains.events.service import lists as lists_svc
from app.domains.events.service import withdrawals as withdrawals_svc
from app.domains.events.service.cancel_question import camp_reason_text
from app.domains.events.service.perms import require_perms, with_effects
from app.shared import time as time_

if TYPE_CHECKING:
    from app.core.bodies import Complete
    from app.domains.accounts.types import Actor
    from app.domains.events.schemas import CancelReason
    from app.domains.events.types import CancelledDay, CancelPreview, DayPlanResult, EffectResult, EventDaySlot


async def cancel_event_day(db: Db, actor: Actor, event_id: str, day_id: str, wish: CancelReason) -> CancelledDay:
    found = await require_perms(db, actor, event_id, "canCancel")
    seen = await access.preview_camp_cancel(found["event"]["id"], day_id)
    if wish.version is not None and wish.version != seen["question"]["version"]:
        raise fail.conflict("Something changed. Check the list again.", {"reason": "version_changed", "preview": seen})
    if not seen["question"]["empty"] and not wish.reason_key and not wish.reason:
        raise AppError(
            "invalid_input",
            "Choose a reason first.",
            {"reason": "reason_required", "field": "reasonKey", "fields": [{"path": "reasonKey", "message": "Choose a reason first."}]},
        )
    reason = camp_reason_text(wish.reason, wish.reason_key, wish.note)

    async def go(t: Db) -> EffectResult:
        done = await withdrawals_svc.cancel_event_day(t, await events_svc.require_event_row(t, found["event"]["id"], for_update=True), day_id, reason)
        summary = "Cancelled. Everyone is told."
        return {
            "result": {
                "notified": done["notified"],
                "refundedCents": done["refundedCents"],
                "owedReducedCents": done["owedReducedCents"],
                "directRefunds": done["directRefunds"],
                "summary": summary,
            },
            "effects": done["effects"],
        }

    return await with_effects(db, go)


async def preview_cancel_event_day(db: Db, actor: Actor, event_id: str, day_id: str) -> CancelPreview:
    found = await require_perms(db, actor, event_id, "canCancel")
    return await access.preview_camp_cancel(found["event"]["id"], day_id)


async def post_day_plan(db: Db, actor: Actor, event_id: str, day_id: str, skills: list[str], note: str | None) -> DayPlanResult:
    found = await require_perms(db, actor, event_id, "canEditEvent")
    async with tx() as t:
        return await day_plan_svc.post_camp_day_plan(t, found["event"], {"eventId": event_id, "dayId": day_id, "skills": skills, "note": note})


async def list_event_days(db: Db, actor: Actor, from_: str | None, to: str | None, days: int, offset_days: int) -> Complete[EventDaySlot]:
    if from_ and to:
        row = await maybe_one(db, calendar_repo.FALLBACK_ZONE, [actor["userId"], actor["providerId"], clock.fixture_business_now()])
        saved = [row[key] for key in ("saved", "coach", "nearest")] if row else []
        zone = next((str(tz) for tz in saved if tz and time_.is_valid_time_zone(str(tz))), "UTC")
        start, end = time_.range_bounds(from_, to, zone)
    else:
        start = clock.business_now() + timedelta(days=offset_days, hours=-2)
        end = start + timedelta(days=days)
    if not timedelta(0) < end - start <= timedelta(days=62):
        raise AppError("invalid_input", "Range must be 1–62 days")
    return {"items": await lists_svc.event_schedule(db, actor, start, end)}
