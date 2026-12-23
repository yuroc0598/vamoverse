from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.text import fill
from app.domains.notifications.service.outbox import enqueue
from app.domains.students.repo import invites as repo
from app.shared.format_groups import name_list
from app.shared.time import today_in
from app.shared.wording import INVITE_TO_COPY

if TYPE_CHECKING:
    from app.domains.students.schemas import SendInvites
    from app.domains.students.types import InviteResult, InviteRow, InviteTarget


async def send_invites(db: Db, provider_id: str, wish: SendInvites) -> InviteResult:
    target: InviteTarget = {"offeringId": wish.offering_id} if wish.offering_id else {"eventId": wish.event_id}
    return await invite_to(db, provider_id, wish.player_ids, target)


async def invite_to(db: Db, provider_id: str, player_ids: list[str], target: InviteTarget) -> InviteResult:
    coach = (await db.query(repo.INVITE_COACH_SQL, [provider_id]))[0]
    if "offeringId" in target:
        what = await maybe_one(db, repo.INVITE_OFFERING_SQL, [target["offeringId"], provider_id, clock.business_now()])
    else:
        what = await maybe_one(db, repo.INVITE_EVENT_SQL, [target["eventId"], provider_id])
    if what is None or not what["link"]:
        raise fail.not_found("Lesson" if "offeringId" in target else "Camp")
    rows = await db.query(
        repo.INVITE_ROWS_SQL,
        [provider_id, list(dict.fromkeys(player_ids)), target.get("offeringId"), target.get("eventId"), clock.business_now()],
    )
    if not rows:
        raise fail.not_found("Student")
    result: InviteResult = {"sent": 0, "skipped": []}
    families: dict[str, list[InviteRow]] = {}
    for r in rows:
        if r["already"]:
            result["skipped"].append({"name": r["name"], "reason": INVITE_TO_COPY["already"]})
            continue
        if r["blocked"]:
            continue
        families.setdefault(r["contactUserId"], []).append(r)
    today = today_in(coach["timezone"])
    for user_id, kids in families.items():
        kid_names = name_list([k["name"] for k in kids])
        link = f"{what['link']}?players={','.join(k['playerId'] for k in kids)}"
        dedupe_key = f"invite:{what['id']}:{user_id}:{today}"
        if await maybe_one(db, repo.INVITE_DEDUPE_SQL, [dedupe_key]):
            result["skipped"].append({"name": kid_names, "reason": INVITE_TO_COPY["today"]})
            continue
        await enqueue(
            db,
            {
                "userId": user_id,
                "kind": "invite.event" if "eventId" in target else "invite.offering",
                "title": fill(INVITE_TO_COPY["title"], coach=coach["name"], who=kid_names, what=what["title"]),
                "body": INVITE_TO_COPY["body"],
                "link": link,
                "dedupeKey": dedupe_key,
            },
        )
        result["sent"] += 1
    return result
