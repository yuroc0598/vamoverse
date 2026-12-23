from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import db
from app.domains.calendar.service.coach_offerings import all_offerings
from app.shared import access as gates

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.schedule.types import InviteTarget


async def invite_targets(actor: Actor) -> list[InviteTarget]:
    provider_id = gates.need_coach(actor)
    result = await all_offerings(db, provider_id, actor["userId"], "lessons")
    out: list[InviteTarget] = []
    for i in result["current"]:
        if i["type"] == "event":
            kind = "tournament" if i["kind"] == "match" else "camp"
            target = {"eventId": i["id"]}
        elif i["kind"] == "group":
            kind = "group"
            target = {"offeringId": i["id"]}
        else:
            continue
        out.append(
            {
                "key": f"{i['type']}:{i['id']}",
                "title": i["title"],
                "detail": i["summary"],
                "kind": kind,
                "target": target,
            }
        )
    return out
