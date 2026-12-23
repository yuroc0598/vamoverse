from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.chat.repo import search_jump as repo
from app.domains.chat.service.anchored_read import ANCHORED_DEFAULT, ANCHORED_MAX
from app.domains.chat.service.read_entitlement import require_read_entitlement
from app.domains.chat.service.reading import present_messages, thread_view_of

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.types import AnchoredWindow, AnchorRow, MessageRow


def _bounded(n: int | None, fallback: int) -> int:
    return min(max(int(n if n is not None else fallback), 0), ANCHORED_MAX)


async def _anchor_of(db: Db, actor: Actor, conversation_id: str, message_id: str) -> AnchorRow | None:
    return await maybe_one(db, repo.ANCHOR_OF_SQL, [message_id, conversation_id, actor["userId"]])


async def open_search_hit(db: Db, actor: Actor, conversation_id: str, message_id: str, before: int | None = None, after: int | None = None) -> AnchoredWindow:
    convo = await require_read_entitlement(db, actor, conversation_id)
    back = _bounded(before, ANCHORED_DEFAULT)
    forward = _bounded(after, ANCHORED_DEFAULT)
    anchor = await _anchor_of(db, actor, conversation_id, message_id)
    if anchor is None:
        raise fail.not_found("Message")
    older = await db.query(repo.side_sql("older"), [conversation_id, actor["userId"], message_id, back + 1])
    newer = await db.query(repo.side_sql("newer"), [conversation_id, actor["userId"], message_id, forward + 1])
    own = await db.query(repo.OWN_ROW, [conversation_id, actor["userId"], message_id])
    rows: list[MessageRow] = [*older[:back][::-1], *own, *newer[:forward]]
    messages = await present_messages(db, actor, convo, rows)
    thread = await thread_view_of(db, actor, convo)
    await require_read_entitlement(db, actor, conversation_id)
    if not await _anchor_of(db, actor, conversation_id, message_id):
        raise fail.not_found("Message")
    return {"anchorId": anchor["id"], "thread": thread, "messages": messages, "hasOlder": len(older) > back, "hasNewer": len(newer) > forward}
