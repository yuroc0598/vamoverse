from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.domains.chat.repo.threads import READER_STATE_SQL
from app.domains.chat.service.threads import member_after_sync, sync_members

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.types import MemberView, ThreadView


async def require_reader(db: Db, actor: Actor, conversation_id: str) -> MemberView:
    return await member_after_sync(sync_members, db, actor, conversation_id, READER_STATE_SQL)


def is_history(convo: MemberView) -> bool:
    return convo["kind"] == "event" and convo["archivedAt"] is not None


def as_read(view: ThreadView, convo: MemberView) -> ThreadView:
    if not is_history(convo):
        return view
    return {**view, "players": None, "dates": [], "pins": [], "nextOccurrenceSessionId": None}
