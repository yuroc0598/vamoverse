from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.chat.repo import read_entitlement as repo
from app.domains.chat.service.group_details import require_still_reader
from app.domains.chat.service.threads import load_convo, one_to_one

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.types import MemberView, ReadEntitled


async def require_read_entitlement(db: Db, actor: Actor, conversation_id: str) -> ReadEntitled:
    convo = await load_convo(db, conversation_id)
    if convo is None:
        raise fail.not_found("Conversation")
    live = await maybe_one(db, repo.LIVE_USER, [actor["userId"]])
    if live is None:
        raise fail.not_found("Conversation")
    member = await maybe_one(db, repo.MEMBER_TIER_SQL, [conversation_id, actor["userId"]])
    if member is None:
        raise fail.not_found("Conversation")
    if convo["kind"] == "adult_group":
        if convo["archivedAt"]:
            raise fail.not_found("Conversation")
    elif not one_to_one(convo["kind"]):
        eligible = await maybe_one(db, repo.eligibility_sql(convo["kind"]), [conversation_id, actor["userId"], clock.business_now()])
        if not eligible or not eligible["ok"]:
            raise fail.not_found("Conversation")
        await require_still_reader(db, conversation_id, actor["userId"])
    view: MemberView = {
        **convo,
        "muted": member["muted"],
        "notifyTier": member["notifyTier"],
        "muteUntil": member["muteUntil"],
        "muteChoice": member["muteChoice"],
    }
    return view
