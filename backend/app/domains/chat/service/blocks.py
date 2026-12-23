from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, tx
from app.core.errors import fail
from app.domains.chat.service.threads import require_coach_thread, user_block_target
from app.domains.settlement.service.settlement import run_effects
from app.domains.students.service.blocking import block
from app.domains.students.service.blocks import block_user, unblock, unblock_user
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.types import BlockResult


async def block_thread(db: Db, actor: Actor, thread_id: str) -> BlockResult:
    other = await user_block_target(db, actor, thread_id)
    if other:
        async with tx() as t:
            await block_user(t, actor["userId"], other)
        return {"blocked": True}
    convo = await require_coach_thread(db, actor, thread_id)
    if not convo["directUserId"]:
        raise fail.bad_request(MESSAGE_COPY["oneToOneOnly"])
    async with tx() as t:
        effects = await block(t, convo["providerId"], convo["directUserId"])
    await run_effects(db, effects)
    return {"blocked": True}


async def unblock_thread(db: Db, actor: Actor, thread_id: str) -> BlockResult:
    other = await user_block_target(db, actor, thread_id)
    if other:
        await unblock_user(db, actor["userId"], other)
        return {"blocked": False}
    convo = await require_coach_thread(db, actor, thread_id)
    if convo["directUserId"]:
        await unblock(db, convo["providerId"], convo["directUserId"])
    return {"blocked": False}
