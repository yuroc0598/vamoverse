from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db
from app.domains.events.repo import capacity as repo
from app.domains.events.service import events as events_svc
from app.domains.events.service.view_calc import SAFE_MAX

if TYPE_CHECKING:
    from app.domains.events.types import RegistrationRow


def spot_kept(reg: RegistrationRow) -> bool:
    if reg["status"] not in ("held", "offered", "invited"):
        return False
    now = clock.ms(clock.business_now())
    ends = [reg.get("offerExpiresAt"), reg.get("holdExpiresAt") if reg["status"] == "held" else None]
    return all(clock.ms(end) > now for end in ends if end is not None)


async def room_for_reg(t: Db, reg: RegistrationRow) -> bool:
    event = await events_svc.require_event_row(t, reg["eventId"], for_update=True)
    [option] = await t.query(repo.OPTION_COVERAGE, [reg["optionId"]])
    kept = spot_kept(reg)
    taken = (await t.query(repo.OPTION_TAKEN_EX_SELF, [reg["optionId"], reg["id"], kept]))[0]["n"]
    option_room = option["capacity"] - taken if option["capacity"] is not None else SAFE_MAX
    scheduled = {d["id"] for d in await t.query(repo.SCHEDULED_DAYS, [reg["eventId"]])}
    covered = [d for d in reg["dayIds"] if d in scheduled]
    if not covered:
        return False
    if kept and reg.get("admittedAt") is not None:
        return True
    event_cap = event["capacity"] if event["capacity"] is not None else SAFE_MAX
    day_room = SAFE_MAX
    for day_id in covered:
        taken = (await t.query(repo.DAY_TAKEN_EX_SELF, [reg["eventId"], day_id, reg["id"], kept]))[0]["n"]
        day_room = min(day_room, event_cap - taken)
    return min(option_room, day_room) > 0
