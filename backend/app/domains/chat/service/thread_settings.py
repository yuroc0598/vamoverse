from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.chat.repo import thread_settings as repo
from app.domains.chat.service.adult_group import set_group_mode
from app.domains.chat.service.called_off import require_reader
from app.domains.chat.service.notify_tier import MUTE_INTERVALS
from app.domains.chat.service.threads import one_to_one, require_coach_thread
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.types import ChatMode, ModeResult, MovedState, NotifyPayload, NotifyState, PinnedState


async def set_muted(db: Db, actor: Actor, conversation_id: str, muted: bool) -> None:
    await require_reader(db, actor, conversation_id)
    await db.query(
        repo.SET_MUTED,
        [conversation_id, actor["userId"], muted],
    )


async def set_notify(db: Db, actor: Actor, conversation_id: str, payload: NotifyPayload) -> NotifyState:
    convo = await require_reader(db, actor, conversation_id)
    if one_to_one(convo["kind"]):
        raise fail.bad_request(MESSAGE_COPY["onlyGroups"])
    if "tier" in payload:
        await db.query(
            repo.SET_NOTIFY_TIER,
            [conversation_id, actor["userId"], payload["tier"]],
        )
    elif payload["mute"] == "always":
        await db.query(
            repo.SET_MUTE_ALWAYS,
            [conversation_id, actor["userId"]],
        )
    else:
        await db.query(
            repo.SET_MUTE_UNTIL,
            [conversation_id, actor["userId"], MUTE_INTERVALS[payload["mute"]], payload["mute"]],
        )
    after = await require_reader(db, actor, conversation_id)
    return {"notifyTier": after["notifyTier"], "muted": after["muted"], "muteUntil": after["muteUntil"], "muteChoice": after["muteChoice"]}


async def set_unread(db: Db, actor: Actor, conversation_id: str, unread: bool) -> None:
    await require_reader(db, actor, conversation_id)
    await db.query(
        repo.SET_UNREAD,
        [conversation_id, actor["userId"], unread],
    )


async def pin_thread(db: Db, actor: Actor, conversation_id: str) -> PinnedState:
    await require_reader(db, actor, conversation_id)
    await db.query(
        repo.PIN_SET,
        [conversation_id, actor["userId"]],
    )
    return {"pinned": True}


async def unpin_thread(db: Db, actor: Actor, conversation_id: str) -> PinnedState:
    await require_reader(db, actor, conversation_id)
    await db.query(repo.PIN_CLEAR, [conversation_id, actor["userId"]])
    return {"pinned": False}


async def move_thread_pin(db: Db, actor: Actor, conversation_id: str, before_id: str | None) -> MovedState:
    await require_reader(db, actor, conversation_id)
    self_row: Any = await maybe_one(db, repo.SELF_PIN_RANK, [conversation_id, actor["userId"]])
    if self_row is None or self_row["rank"] is None:
        raise fail.conflict("Pin this chat before reordering it.", {"reason": "not_pinned"})
    if before_id == conversation_id:
        return {"moved": False}
    if before_id is not None:
        await require_reader(db, actor, before_id)
        target_row: Any = await maybe_one(db, repo.SELF_PIN_RANK, [before_id, actor["userId"]])
        if target_row is None or target_row["rank"] is None:
            raise fail.conflict("Pin this chat before reordering it.", {"reason": "not_pinned"})
    pinned = await db.query(
        repo.PINNED_LIST,
        [actor["userId"]],
    )
    if before_id is None:
        if pinned[-1]["id"] == conversation_id:
            return {"moved": False}
        rest = [r for r in pinned if r["id"] != conversation_id]
        await db.query(
            repo.SET_RANK,
            [conversation_id, actor["userId"], rest[-1]["rank"] + 1 if rest else 0],
        )
        return {"moved": True}
    self_idx = next(i for i, r in enumerate(pinned) if r["id"] == conversation_id)
    rest = [r for r in pinned if r["id"] != conversation_id]
    at = next(i for i, r in enumerate(rest) if r["id"] == before_id)
    if self_idx == next(i for i, r in enumerate(pinned) if r["id"] == before_id) - 1:
        return {"moved": False}
    target = rest[at]["rank"]
    rank = target - 1 if at == 0 else (rest[at - 1]["rank"] + target) / 2
    await db.query(repo.SET_RANK, [conversation_id, actor["userId"], rank])
    return {"moved": True}


async def hide_thread(db: Db, actor: Actor, conversation_id: str) -> None:
    await require_reader(db, actor, conversation_id)
    await db.query(
        repo.HIDE_THREAD,
        [conversation_id, actor["userId"]],
    )


async def set_mode(db: Db, actor: Actor, conversation_id: str, mode: ChatMode) -> None:
    convo = await require_coach_thread(db, actor, conversation_id)
    if one_to_one(convo["kind"]):
        raise fail.bad_request(MESSAGE_COPY["onlyGroups"])
    await db.query(repo.SET_MODE, [conversation_id, mode])


async def set_thread_mode(db: Db, actor: Actor, conversation_id: str, mode: ChatMode) -> ModeResult:
    if not await set_group_mode(actor, conversation_id, mode):
        await set_mode(db, actor, conversation_id, mode)
    return {"mode": mode}
