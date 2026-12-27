from __future__ import annotations

import hashlib
from typing import Any

from app.core.db import Db, maybe_one
from app.domains.chat.repo import cancels as repo
from app.domains.chat.service import family_cancel as fmt
from app.domains.chat.service.threads import direct_thread, name_of
from app.domains.chat.service.updates import post_update
from app.domains.chat.types import PostUpdateInput
from app.shared.format_groups import name_list
from app.shared.names import first_name


async def post_camp_took_off(t: Db, registration_ids: list[str], day_ids: list[str], reason: str | None = None) -> dict[str, list[str]]:
    rows = await t.query(repo.CANCEL_REGS, [registration_ids]) if registration_ids else []
    days = await t.query(repo.TOOK_DAY_STARTS, [day_ids]) if day_ids else []
    if not rows or not days:
        return {"chats": []}
    chats: list[str] = []
    families: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        families.setdefault(row["familyUserId"], []).append(row)
    for family, mine in families.items():
        mine.sort(key=lambda r: (r["birth_year"] or 9999, r["playerName"]))
        first = mine[0]
        provider = first["providerId"]
        prow = await maybe_one(t, repo.PROVIDER_USER, [provider])
        coach = first_name(await name_of(t, prow["userId"])) if prow else ""
        names = list(dict.fromkeys(first_name(r["playerName"]) for r in mine))
        starts = [d["starts_at"] for d in days]
        when = fmt._at(starts[0], first["timezone"]) if len(starts) == 1 else fmt._when_all(starts, first["timezone"])
        params: dict[str, str] = {"coach": coach, "who": name_list(names), "item": first["title"], "when": when}
        if reason:
            params["detail"] = reason
        stamp = ",".join(sorted(day_ids))
        key = hashlib.sha1(f"{stamp}:{','.join(sorted(r['id'] for r in mine))}".encode()).hexdigest()[:16]
        thread_id = await direct_thread(t, provider, family)
        if thread_id is None:
            continue
        payload: PostUpdateInput = {
            "kind": "camp_took_off",
            "eventKey": f"camp_took_off:{first['id']}:{key}",
            "actor": "coach",
            "target": {"direct": {"providerId": provider, "familyUserId": family}},
            "params": params,
            "subject": {"type": "registration", "id": first["id"]},
        }
        await post_update(t, payload)
        chats.append(thread_id)
    return {"chats": chats}
