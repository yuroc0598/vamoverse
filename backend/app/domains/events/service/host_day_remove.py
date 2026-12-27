from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, dry_run
from app.core.errors import fail
from app.domains.chat.service import camp_takeoff as chat_takeoff
from app.domains.events.service import registration_records as records_svc
from app.domains.events.service import withdrawals as withdrawals_svc
from app.domains.events.service.events import require_event_row
from app.domains.events.service.perms import require_perms, with_effects
from app.domains.events.service.quote_snapshots import snapshot_version, takeoff_snapshot
from app.domains.events.service.takeoff_words import takeoff_money_text

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.types import EffectResult, TakeoffDayResult, TakeoffDaysPreview, TakeoffDaysResult


async def preview_takeoff_days(db: Db, actor: Actor, registration_id: str, day_ids: list[str]) -> TakeoffDaysPreview:
    reg = await records_svc.require_registration(db, registration_id)
    await require_perms(db, actor, reg["eventId"], "canManageMoney")

    async def go(t: Db) -> TakeoffDaysPreview:
        event = await require_event_row(t, reg["eventId"])
        row = await records_svc.get_registration(t, registration_id)
        assert row is not None
        days = []
        for day_id in dict.fromkeys(day_ids):
            done = await withdrawals_svc.remove_signup_day(t, registration_id, day_id, None, actor["userId"])
            days.append(
                {
                    "dayId": done["dayId"],
                    "dayLabel": done["dayLabel"],
                    "shareCents": done["shareCents"],
                    "refundedCents": done["refundedCents"],
                    "back": done["back"],
                }
            )
        return {"days": days, "version": snapshot_version(await takeoff_snapshot(t, event, row, day_ids))}

    return await dry_run(go)


async def takeoff_days(db: Db, actor: Actor, registration_id: str, day_ids: list[str], version: str | None, reason: str | None) -> TakeoffDaysResult:
    reg = await records_svc.require_registration(db, registration_id)
    await require_perms(db, actor, reg["eventId"], "canManageMoney")

    async def go(t: Db) -> EffectResult:
        locked = await records_svc.lock_registration(t, registration_id)
        if version is not None and snapshot_version(await takeoff_snapshot(t, locked["event"], locked["reg"], day_ids)) != version:
            raise fail.conflict("The request changed. Check it again.", {"reason": "changed"})
        results: list[TakeoffDayResult] = []
        effects = records_svc.no_effects()
        for day_id in dict.fromkeys(day_ids):
            done = await withdrawals_svc.remove_signup_day(t, registration_id, day_id, reason, actor["userId"])
            records_svc.add_effects(effects, done["effects"])
            results.append(
                {
                    "dayId": done["dayId"],
                    "dayLabel": done["dayLabel"],
                    "shareCents": done["shareCents"],
                    "refundedCents": done["refundedCents"],
                    "back": done["back"],
                }
            )
        view = await records_svc.registration_view(t, registration_id)
        whole = view["status"] == "cancelled"
        labels = ", ".join(r["dayLabel"] for r in results)
        await chat_takeoff.post_camp_took_off(t, [registration_id], [r["dayId"] for r in results], reason)
        return {
            "result": {
                "registration": view,
                "results": results,
                "wholeRemoved": whole,
                "message": f"{view['playerName']} is off {labels}. {takeoff_money_text(results)}",
            },
            "effects": effects,
        }

    return await with_effects(db, go)
