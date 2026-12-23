from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.unset import UNSET
from app.domains.chat.repo import anchored_read as repo
from app.domains.chat.service.group_details import require_still_reader
from app.domains.chat.service.reading import message_rows, present_messages, thread_view_of
from app.domains.chat.service.threads import one_to_one, require_member
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.types import AnchoredWindow

ANCHORED_DEFAULT = 25

ANCHORED_MAX = 100


def _bounded(n: int | float | None, fallback: int) -> int:
    value = fallback if n is None or n is UNSET else n
    return min(max(int(value), 0), ANCHORED_MAX)


async def read_around(db: Db, actor: Actor, conversation_id: str, message_id: str, before: int | None = None, after: int | None = None) -> AnchoredWindow:
    convo = await require_member(db, actor, conversation_id)
    if one_to_one(convo["kind"]):
        raise fail.bad_request(MESSAGE_COPY["onlyGroups"])
    await require_still_reader(db, conversation_id, actor["userId"])
    back = _bounded(before, ANCHORED_DEFAULT)
    forward = _bounded(after, ANCHORED_DEFAULT)
    anchor: Any = await maybe_one(
        db,
        repo.ANCHOR_SQL,
        [message_id, conversation_id, actor["userId"]],
    )
    if not anchor:
        raise fail.not_found("Message")

    async def side(direction: str, limit: int) -> list[Any]:
        op = "<" if direction == "older" else ">"
        order = "DESC" if direction == "older" else "ASC"
        return await db.query(
            repo.side_sql(op, order),
            [conversation_id, actor["userId"], message_id, limit + 1],
        )

    older = await side("older", back)
    newer = await side("newer", forward)
    own = await db.query(
        repo.OWN_SQL,
        [conversation_id, actor["userId"], message_id],
    )
    rows = [*older[:back][::-1], *own, *newer[:forward]]
    messages = await present_messages(db, actor, convo, message_rows(rows))
    await require_still_reader(db, conversation_id, actor["userId"])
    return {
        "anchorId": anchor["id"],
        "thread": await thread_view_of(db, actor, convo),
        "messages": messages,
        "hasOlder": len(older) > back,
        "hasNewer": len(newer) > forward,
    }
