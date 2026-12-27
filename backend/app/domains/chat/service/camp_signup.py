from __future__ import annotations

import hashlib
from typing import TYPE_CHECKING

from app.core.db import Db
from app.domains.chat.repo import signup as repo
from app.domains.chat.service import family_cancel as fmt
from app.domains.chat.service.threads import direct_thread
from app.domains.chat.service.updates import post_update
from app.domains.chat.types import PostUpdateInput
from app.shared.format_groups import name_list
from app.shared.names import first_name

if TYPE_CHECKING:
    from app.domains.events.types import EventRow, RegistrationRow


def short_names(names: list[str]) -> str:
    joined = name_list(names)
    if len(joined) <= 150:
        return joined
    return f"{names[0]} and {len(names) - 1} others"


async def post_camp_signed_up(t: Db, event: EventRow, regs: list[RegistrationRow]) -> dict[str, list[str]]:
    if not regs:
        return {"chats": []}
    first = regs[0]
    provider = first["providerId"]
    family = first["bookedByUserId"]
    names = list(dict.fromkeys(first_name(r["playerName"]) for r in regs))
    scheduled = await t.query(repo.SCHEDULED_DAYS, [first["eventId"]])
    wanted: set[str] = set()
    for reg in regs:
        day_ids = reg["dayIds"]
        wanted.update(d["id"] for d in scheduled if day_ids is None or d["id"] in day_ids)
    starts = [d["starts_at"] for d in scheduled if d["id"] in wanted]
    if not starts:
        return {"chats": []}
    when = fmt._at(starts[0], event["timezone"]) if len(starts) == 1 else fmt._when_all(starts, event["timezone"])
    params: dict[str, str] = {"who": short_names(names), "item": event["title"], "when": when}
    key = hashlib.sha1(f"signed:{','.join(sorted(r['id'] for r in regs))}".encode()).hexdigest()[:16]
    thread_id = await direct_thread(t, provider, family)
    if thread_id is None:
        return {"chats": []}
    payload: PostUpdateInput = {
        "kind": "camp_signed_up",
        "eventKey": f"camp_signed_up:{first['id']}:{key}",
        "actor": "family",
        "target": {"direct": {"providerId": provider, "familyUserId": family}},
        "params": params,
        "subject": {"type": "registration", "id": first["id"]},
    }
    await post_update(t, payload)
    return {"chats": [thread_id]}
