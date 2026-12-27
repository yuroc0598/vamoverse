from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core.db import Db, in_transaction, maybe_one, tx
from app.core.errors import AppError, fail
from app.core.unset import UNSET
from app.domains.chat.repo import message_actions as repo
from app.domains.chat.repo import sending as send_repo
from app.domains.chat.service.broadcasts import broadcast_for_message, sync_group_broadcast_from_message
from app.domains.chat.service.mentions import check_mention_spans, invalid_mention, resolve_mention_refs
from app.domains.chat.service.message_extras import EMOJI, QUOTABLE
from app.domains.chat.service.reading import message_rows, present_messages
from app.domains.chat.service.send_texts import SEND_COPY
from app.domains.chat.service.sending import send_blocker
from app.domains.chat.service.threads import one_to_one, require_member, require_member_rows
from app.domains.chat.types import Convo, Message, ReactionAnswer

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor


def _invalid(message: str, reason: str) -> AppError:
    return AppError("invalid_input", message, {"reason": reason})


async def _row(t: Db, conversation_id: str, message_id: str) -> Any:
    found: Any = await maybe_one(t, repo.MESSAGE_IN_THREAD, [message_id, conversation_id])
    if not found:
        raise fail.not_found("Message")
    return found


async def _writable(db: Db, actor: Actor, convo: Convo) -> None:
    blocker = await send_blocker(db, actor, convo)
    if blocker:
        raise fail.forbidden(blocker)


def _mine(row: Any, actor: Actor) -> bool:
    return row["senderUserId"] is not None and row["senderUserId"] == actor["userId"]


async def _presented(db: Db, actor: Actor, convo: Convo, message_id: str) -> Message:
    rows = await db.query(repo.single_sql(), [convo["id"], actor["userId"], message_id])
    if not rows:
        raise fail.not_found("Message")
    [message] = await present_messages(db, actor, convo, message_rows(rows))
    return message


async def _same_mentions(t: Db, message_id: str, targets: dict[str, str], spans: list[Any]) -> bool:
    old_users = sorted(r["mentioned_user_id"] for r in await t.query(repo.MENTIONS_OF, [message_id]))
    if old_users != sorted(targets.values()):
        return False
    old_spans = sorted((r["mentioned_user_id"], r["start_offset"], r["end_offset"]) for r in await t.query(repo.SPANS_OF, [message_id]))
    return old_spans == sorted((targets[s["ref"]], s["start"], s["end"]) for s in spans)


async def edit_message(
    db: Db, actor: Actor, conversation_id: str, message_id: str, body: str, mentions: list[str] | None = None, mention_spans: Any = UNSET
) -> Message:
    convo = await require_member(db, actor, conversation_id)
    await _writable(db, actor, convo)
    async with tx() as t:
        row = await _row(t, conversation_id, message_id)
        if row["deletedAt"] is not None:
            raise fail.conflict("That message was deleted.", {"reason": "deleted"})
        if not _mine(row, actor):
            raise fail.forbidden("Only the author can edit this message.", {"reason": "not_author"})
        if row["kind"] != "text":
            raise fail.forbidden("Only text messages can be edited.", {"reason": "not_text"})
        delivery = await broadcast_for_message(t, conversation_id, message_id)
        if delivery and delivery["mode"] == "private":
            raise fail.conflict(SEND_COPY["broadcastDelivery"], {"reason": "broadcast_delivery"})
        if one_to_one(convo["kind"]) and mentions:
            raise invalid_mention()
        if one_to_one(convo["kind"]) and mention_spans is not UNSET and not (isinstance(mention_spans, list) and len(mention_spans) == 0):
            raise invalid_mention()
        targets = await resolve_mention_refs(t, conversation_id, convo["providerId"], actor["userId"], mentions)
        mentioned = list(dict.fromkeys(targets.values()))
        spans = check_mention_spans(body, mentions, mention_spans)
        if row["body"] == body and await _same_mentions(t, message_id, targets, spans):
            return await _presented(t, actor, convo, message_id)
        await t.query(repo.UPDATE_BODY, [message_id, conversation_id, body])
        await t.query(repo.CLEAR_MENTIONS, [message_id])
        await t.query(repo.CLEAR_SPANS, [message_id])
        for user_id in mentioned:
            await t.query(send_repo.INSERT_MENTION, [message_id, conversation_id, user_id])
        for ordinal, span in enumerate(spans):
            await t.query(send_repo.INSERT_SPAN, [message_id, ordinal, conversation_id, targets[span["ref"]], span["start"], span["end"]])
        if delivery and delivery["mode"] == "group":
            await sync_group_broadcast_from_message(t, conversation_id, message_id, body)
        return await _presented(t, actor, convo, message_id)


async def delete_message(db: Db, actor: Actor, conversation_id: str, message_id: str) -> Message:
    convo = await require_member(db, actor, conversation_id)
    await _writable(db, actor, convo)
    async with tx() as t:
        row = await _row(t, conversation_id, message_id)
        if not _mine(row, actor):
            raise fail.forbidden("Only the author can delete this message.", {"reason": "not_author"})
        if row["kind"] not in QUOTABLE:
            raise fail.forbidden("That message can’t be deleted.", {"reason": "not_deletable"})
        delivery = await broadcast_for_message(t, conversation_id, message_id)
        if delivery and delivery["mode"] == "private" and not delivery["deleted"] and row["deletedAt"] is None:
            raise fail.conflict(SEND_COPY["broadcastDelivery"], {"reason": "broadcast_delivery"})
        if row["deletedAt"] is None:
            await t.query(repo.SOFT_DELETE, [message_id, conversation_id])
            await t.query(repo.CLEAR_MENTIONS, [message_id])
            await t.query(repo.CLEAR_SPANS, [message_id])
            await t.query(repo.CLEAR_REACTIONS, [message_id])
            await t.query(repo.CLEAR_PIN, [conversation_id, message_id])
            if delivery and delivery["mode"] == "group":
                await sync_group_broadcast_from_message(t, conversation_id, message_id, None)
        return await _presented(t, actor, convo, message_id)


async def _reactable(db: Db, actor: Actor, conversation_id: str, message_id: str) -> tuple[Convo, Any]:
    convo = await (require_member_rows if in_transaction(db) else require_member)(db, actor, conversation_id)
    await _writable(db, actor, convo)
    row = await _row(db, conversation_id, message_id)
    if row["kind"] not in QUOTABLE:
        raise fail.forbidden("That message can’t get a reaction.", {"reason": "not_reactable"})
    if row["deletedAt"] is not None:
        raise fail.conflict("That message was deleted.", {"reason": "deleted"})
    return convo, row


async def _reaction_answer(db: Db, actor: Actor, conversation_id: str, message_id: str) -> ReactionAnswer:
    rows = await db.query(repo.REACTIONS_FOR, [[message_id]])
    by_emoji: dict[str, dict[str, Any]] = {}
    for r in rows:
        slot = by_emoji.setdefault(r["emoji"], {"count": 0, "mine": False})
        slot["count"] += 1
        if r["user_id"] == actor["userId"]:
            slot["mine"] = True
    return {"messageId": message_id, "reactions": [{"emoji": emoji, "count": slot["count"], "mine": slot["mine"]} for emoji, slot in sorted(by_emoji.items())]}


async def put_reaction(db: Db, actor: Actor, conversation_id: str, message_id: str, emoji: str) -> ReactionAnswer:
    if emoji not in EMOJI:
        raise _invalid("That reaction isn’t available.", "emoji_invalid")
    await _reactable(db, actor, conversation_id, message_id)
    async with tx() as t:
        await _reactable(t, actor, conversation_id, message_id)
        await t.query(repo.UPSERT_REACTION, [message_id, actor["userId"], emoji])
        return await _reaction_answer(t, actor, conversation_id, message_id)


async def delete_reaction(db: Db, actor: Actor, conversation_id: str, message_id: str) -> ReactionAnswer:
    await _reactable(db, actor, conversation_id, message_id)
    async with tx() as t:
        await _reactable(t, actor, conversation_id, message_id)
        await t.query(repo.DELETE_REACTION, [message_id, actor["userId"]])
        return await _reaction_answer(t, actor, conversation_id, message_id)
