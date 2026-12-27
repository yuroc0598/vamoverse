from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import clock, text
from app.core.db import Db, maybe_one, tx
from app.core.errors import AppError, fail
from app.core.ids import next_message_id
from app.core.text import fill
from app.core.unset import UNSET
from app.domains.chat.repo import sending as repo
from app.domains.chat.service.class_mode import is_date_chat_archived
from app.domains.chat.service.members import member_label, removed, removed_name
from app.domains.chat.service.mention_labels import mention_spans_for
from app.domains.chat.service.mentions import check_mention_spans, invalid_mention, resolve_mention_refs
from app.domains.chat.service.message_contacts import resolve_contacts
from app.domains.chat.service.message_details import preview
from app.domains.chat.service.message_extras import can_for, quotes_for
from app.domains.chat.service.notify_tier import plain_send_pushes
from app.domains.chat.service.send_texts import SEND_COPY, block_refusal
from app.domains.chat.service.threads import is_host, may_pin_in, name_of, one_to_one, require_member, standing
from app.domains.chat.types import (
    BlockConvo,
    BlockState,
    Convo,
    GroupSendBlock,
    MeRow,
    Message,
    MessageLocation,
    RichContact,
    RichSend,
    SendSpec,
    SharedContact,
    Shown,
)
from app.domains.connections.copy import FOLLOW_COPY
from app.domains.connections.service.follows import count_pair_message, pair_state
from app.domains.notifications.service.outbox import enqueue
from app.domains.notifications.types import NotificationInput
from app.domains.students.service.blocks import either_blocked, is_blocked
from app.shared.names import first_name
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.schemas import SendMessage


def _finite(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value == value and value not in (float("inf"), float("-inf"))


async def block_state(db: Db, convo: BlockConvo, user_id: str) -> BlockState:
    if convo["kind"] == "pair":
        pair = convo["pairUsers"]
        assert pair is not None
        other = next(u for u in pair if u != user_id)
    else:
        other = convo["directUserId"] if user_id == convo["providerUserId"] else convo["providerUserId"]
        assert other is not None
    r: Any = await maybe_one(
        db,
        repo.BLOCK_PAIR,
        [user_id, other],
    )
    if convo["kind"] == "direct":
        provider_id = convo["providerId"]
        family_id = convo["directUserId"]
        assert provider_id is not None and family_id is not None
        coach_blocked = await is_blocked(db, provider_id, family_id)
    else:
        coach_blocked = False
    coach_side = user_id == convo["providerUserId"]
    cross_pair = convo["kind"] == "pair" and not r["mine"] and not r["theirs"] and await either_blocked(db, user_id, other)
    return BlockState(
        other=other,
        mine=bool(r["mine"] or (coach_side and coach_blocked)),
        theirs=bool(r["theirs"] or ((not coach_side) and coach_blocked) or cross_pair),
        coachBlocked=coach_blocked,
    )


async def group_send_block(db: Db, actor: Actor, convo: Convo) -> GroupSendBlock | None:
    coach_name = convo["coachName"]
    assert coach_name is not None
    provider_id = convo["providerId"]
    provider_user_id = convo["providerUserId"]
    assert provider_id is not None and provider_user_id is not None
    if actor["userId"] != provider_user_id and await is_blocked(db, provider_id, actor["userId"]):
        return await block_refusal(db, provider_id, actor["userId"], provider_user_id, coach_name, False)
    if convo["mode"] == "announcement" and not await is_host(db, convo, actor["userId"]):
        return {"message": fill(MESSAGE_COPY["announcement"], coach=coach_name), "reason": "announcement"}
    return None


async def _pair_limit(db: Db, actor: Actor, other_id: str, other_name: str, for_post: bool = False) -> GroupSendBlock | None:
    left = (await pair_state(db, actor["userId"], other_id))["leftA"]
    if left is None:
        return None
    if not actor["phoneVerified"]:
        return {"message": fill(SEND_COPY["verifyPhone"], name=other_name), "reason": "phone_not_verified"}
    if left == 0:
        key = "limitRefused" if for_post else "limitReached"
        return {"message": fill(FOLLOW_COPY[key], name=first_name(other_name)), "reason": "limit_reached"}
    return None


async def send_refusal(db: Db, actor: Actor, convo: Convo, blocks: BlockState | None = None, for_post: bool = False) -> GroupSendBlock | None:
    if convo["kind"] == "offering" and convo["sessionId"]:
        if await is_date_chat_archived(db, convo):
            return {"message": MESSAGE_COPY["archivedChat"], "reason": "archived"}
    elif convo["archivedAt"]:
        return {"message": MESSAGE_COPY["archivedChat"], "reason": "archived"}
    if convo["kind"] == "pair":
        b = blocks if blocks is not None else await block_state(db, convo, actor["userId"])
        name = await name_of(db, b["other"])
        if b["mine"]:
            return {"message": fill(MESSAGE_COPY["youBlocked"], name=name), "reason": "blocked_pair"}
        if b["theirs"]:
            return {"message": fill(MESSAGE_COPY["cantMessage"], name=name), "reason": "blocked_pair"}
        return await _pair_limit(db, actor, b["other"], name, for_post)
    if convo["kind"] == "adult_group":
        if convo["mode"] == "announcement" and actor["userId"] != convo["ownerUserId"]:
            owner = convo["ownerUserId"]
            assert owner is not None
            return {"message": f"Only {first_name(await name_of(db, owner))} posts here.", "reason": "announcement"}
        return None
    provider_id = convo["providerId"]
    coach_name = convo["coachName"]
    assert provider_id is not None and coach_name is not None
    if convo["kind"] != "direct":
        return await group_send_block(db, actor, convo)
    family_user_id = convo["directUserId"]
    assert family_user_id is not None
    coach_side = actor["userId"] == convo["providerUserId"]
    b = blocks if blocks is not None else await block_state(db, convo, actor["userId"])
    if b["mine"] or b["theirs"]:
        provider_user_id = convo["providerUserId"]
        assert provider_user_id is not None
        other_id = family_user_id if coach_side else provider_user_id
        other_name = await name_of(db, family_user_id) if coach_side else coach_name
        return await block_refusal(db, provider_id, actor["userId"], other_id, other_name, b["mine"])
    s = await standing(db, provider_id, family_user_id)
    if removed(s):
        if coach_side:
            return {"message": fill(MESSAGE_COPY["removedByCoach"], name=await removed_name(db, provider_id, family_user_id)), "reason": "removed"}
        return {"message": fill(MESSAGE_COPY["removedStudent"], coach=coach_name), "reason": "removed"}
    provider_user_id = convo["providerUserId"]
    assert provider_user_id is not None
    return await _pair_limit(
        db, actor, family_user_id if coach_side else provider_user_id, await name_of(db, family_user_id) if coach_side else coach_name, for_post
    )


async def send_blocker(db: Db, actor: Actor, convo: Convo, blocks: BlockState | None = None) -> str | None:
    refusal = await send_refusal(db, actor, convo, blocks)
    return refusal["message"] if refusal else None


async def _rich_content(t: Db, body: str, rich: RichSend | None) -> tuple[MessageLocation | None, SharedContact | None, str]:
    loc: MessageLocation | None = None
    contact: SharedContact | None = None
    location: Any = rich.get("location") if rich is not None else None
    if location is not None:
        lat = location.get("lat")
        lng = location.get("lng")
        label = location.get("label")
        if not _finite(lat) or lat < -90 or lat > 90 or not _finite(lng) or lng < -180 or lng > 180:
            raise fail.bad_request("That location isn’t valid.", {"reason": "location_invalid"})
        trimmed = text.trim(label) if label is not None else ""
        loc = MessageLocation(lat=lat, lng=lng, label=text.cut(trimmed, 0, 120) if trimmed else None)
        if not text.trim(body):
            body = loc["label"] or "Shared location"
    shared: Any = rich.get("contact") if rich is not None else None
    if shared is not None:
        player_id = shared.get("playerId")
        provider_id = shared.get("providerId")
        if (1 if player_id else 0) + (1 if provider_id else 0) != 1:
            raise fail.bad_request("Share one contact: a player or a coach.", {"reason": "contact_invalid"})
        if player_id:
            p: Any = await maybe_one(t, repo.CONTACT_PLAYER, [player_id])
            if not p:
                raise fail.not_found("Player")
            if p["junior"]:
                raise fail.bad_request("Contacts can’t include juniors.", {"reason": "contact_junior"})
            contact = {"playerId": player_id, "providerId": None, "name": p["name"]}
        else:
            p: Any = await maybe_one(t, repo.CONTACT_PROVIDER, [provider_id])
            if not p:
                raise fail.not_found("Coach")
            contact = {"playerId": None, "providerId": provider_id, "name": p["name"]}
        if not text.trim(body):
            body = contact["name"]
    return loc, contact, body


async def _notify_recipients(flow: SendSpec) -> None:
    recipients = await flow.t.query(
        repo.RECIPIENTS_SQL,
        [flow.conversation_id, flow.actor["userId"]],
    )
    mentioned_set = set(flow.mentioned)
    broadcast = not one_to_one(flow.convo["kind"]) and flow.convo["kind"] != "adult_group" and flow.convo["mode"] == "announcement" and flow.host
    link = f"/messages/{flow.conversation_id}"
    for r in recipients:
        name = (
            flow.actor["displayName"]
            if one_to_one(flow.convo["kind"])
            else member_label(
                r["host"],
                Shown(
                    mine=False,
                    host=flow.host,
                    showName=flow.me["showName"],
                    alias=flow.me["alias"],
                    name=flow.actor["displayName"],
                    photoUrl=flow.me["photoUrl"],
                ),
            )
        )
        title = fill(MESSAGE_COPY["from"], name=name) if one_to_one(flow.convo["kind"]) else fill(MESSAGE_COPY["fromIn"], name=name, title=flow.convo["title"])
        emailed: Any = await maybe_one(
            flow.t,
            repo.EMAILED_RECENTLY,
            [r["userId"], link],
        )
        note = NotificationInput(
            userId=r["userId"],
            kind="message.broadcast" if broadcast else "message.new",
            title=title,
            body=preview(flow.body),
            link=link,
            dedupeKey=f"msg:{flow.msg_id}:{r['userId']}",
        )
        if emailed:
            note["email"] = False
        if not plain_send_pushes(r["tier"], r["userId"] in mentioned_set):
            note["push"] = False
        await enqueue(flow.t, note)


async def _answer(flow: SendSpec, quote_of: str | None = None) -> Message:
    spans_for = await mention_spans_for(
        flow.t, flow.conversation_id, flow.actor["userId"], flow.host, [{"key": flow.msg_id, "messageId": flow.msg_id, "body": flow.body}]
    )
    sent = spans_for.get(flow.msg_id)
    contact_card = None
    if flow.contact:
        cards = await resolve_contacts(
            flow.t,
            flow.actor,
            [
                {
                    "id": flow.msg_id,
                    "kind": "contact",
                    "body": flow.contact["name"],
                    "contactPlayerId": flow.contact["playerId"],
                    "contactProviderId": flow.contact["providerId"],
                }
            ],
        )
        contact_card = cards.get(flow.msg_id)
    quotes = await quotes_for(flow.t, flow.convo, flow.actor["userId"], flow.host, [{"quoteOf": quote_of}]) if quote_of else {}
    message = Message(
        id=flow.msg_id,
        mentionsMe=False,
        kind=flow.kind,
        body=flow.body,
        createdAt=clock.now(),
        mine=True,
        sentVia=None,
        fromCoach=flow.host,
        senderName=flow.actor["displayName"],
        senderUsername=flow.actor["username"],
        senderPhotoUrl=flow.me["photoUrl"],
        system=None,
        update=None,
        location=flow.loc,
        contact=contact_card,
        senderShownAs="real",
        senderProfile=None,
        quote=quotes.get(quote_of) if quote_of else None,
        editedAt=None,
        deleted=False,
        reactions=[],
        can=can_for(
            mine=True,
            kind=flow.kind,
            deleted=False,
            writable=True,
            may_pin=not one_to_one(flow.convo["kind"]) and may_pin_in(flow.convo, flow.actor["userId"]),
        ),
        broadcast=None,
    )
    if sent:
        message["mentionSpans"] = sent
    return message


async def send_from(db: Db, actor: Actor, conversation_id: str, sent: SendMessage) -> Message:
    rich: RichSend = {}
    if sent.location is not None:
        rich["location"] = {"lat": sent.location.lat, "lng": sent.location.lng, "label": sent.location.label}
    if sent.contact is not None:
        shared: RichContact = {}
        if sent.contact.player_id is not None:
            shared["playerId"] = sent.contact.player_id
        if sent.contact.provider_id is not None:
            shared["providerId"] = sent.contact.provider_id
        rich["contact"] = shared
    return await send_message(
        db,
        actor,
        conversation_id,
        sent.body or "",
        sent.mentions,
        sent.mention_spans if "mention_spans" in sent.model_fields_set else UNSET,
        rich or None,
        quote_of=sent.quote_of,
    )


async def check_quote(t: Db, conversation_id: str, quote_of: str | None) -> None:
    if quote_of is None:
        return
    quoted: Any = await maybe_one(t, repo.QUOTE_CANDIDATE, [quote_of, conversation_id])
    if not quoted or quoted["kind"] not in ("text", "location", "contact") or quoted["deleted_at"] is not None:
        raise AppError("invalid_input", "That message can’t be quoted.", {"reason": "quote_invalid"})


async def send_message(
    db: Db,
    actor: Actor,
    conversation_id: str,
    body: str,
    mentions: list[str] | None = None,
    mention_spans: Any = UNSET,
    rich: RichSend | None = None,
    quote_of: str | None = None,
) -> Message:
    convo = await require_member(db, actor, conversation_id)
    refusal = await send_refusal(db, actor, convo, None, True)
    if refusal:
        raise fail.forbidden(refusal["message"], {"reason": refusal["reason"]})
    kind = (
        "contact" if rich is not None and rich.get("contact") is not None else "location" if rich is not None and rich.get("location") is not None else "text"
    )
    if kind != "text" and (len(mentions or []) > 0 or mention_spans is not UNSET):
        raise invalid_mention()
    msg_id = next_message_id()
    async with tx() as t:
        if one_to_one(convo["kind"]):
            other_id = (await block_state(t, convo, actor["userId"]))["other"]
            left = await count_pair_message(t, actor["userId"], other_id)
            if left is not None and kind != "text":
                raise fail.forbidden(fill(SEND_COPY["limitRich"], name=await name_of(t, other_id)), {"reason": "limit_rich"})
        if one_to_one(convo["kind"]) and mentions:
            raise invalid_mention()
        if one_to_one(convo["kind"]) and mention_spans is not UNSET and not (isinstance(mention_spans, list) and len(mention_spans) == 0):
            raise invalid_mention()
        loc, contact, body = await _rich_content(t, body, rich)
        await check_quote(t, conversation_id, quote_of)
        targets = await resolve_mention_refs(t, conversation_id, convo["providerId"], actor["userId"], mentions)
        mentioned = list(dict.fromkeys(targets.values()))
        spans = check_mention_spans(body, mentions, mention_spans)
        await t.query(
            repo.INSERT_MESSAGE,
            [
                msg_id,
                conversation_id,
                actor["userId"],
                body,
                kind,
                loc["lat"] if loc else None,
                loc["lng"] if loc else None,
                loc["label"] if loc else None,
                contact["playerId"] if contact else None,
                contact["providerId"] if contact else None,
                quote_of,
            ],
        )
        for user_id in mentioned:
            await t.query(repo.INSERT_MENTION, [msg_id, conversation_id, user_id])
        for ordinal, span in enumerate(spans):
            await t.query(
                repo.INSERT_SPAN,
                [msg_id, ordinal, conversation_id, targets[span["ref"]], span["start"], span["end"]],
            )
        await t.query(repo.TOUCH_CONVO, [conversation_id])
        await t.query(repo.TOUCH_READER, [conversation_id, actor["userId"]])
        host = await is_host(t, convo, actor["userId"])
        me: MeRow | None = await maybe_one(
            t,
            repo.ME_ROW,
            [conversation_id, actor["userId"]],
        )
        assert me is not None
        spec = SendSpec(t, convo, actor, conversation_id, msg_id, kind, body, host, me, loc, contact, mentioned)
        await _notify_recipients(spec)
        return await _answer(spec, quote_of)
