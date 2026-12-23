from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import clock, text
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.ids import new_id
from app.core.text import fill
from app.core.unset import UNSET
from app.domains.chat.repo import sending as repo
from app.domains.chat.service.members import member_label, removed, removed_name
from app.domains.chat.service.mention_labels import mention_spans_for
from app.domains.chat.service.mentions import check_mention_spans, invalid_mention, resolve_mention_refs
from app.domains.chat.service.message_details import preview, resolve_contacts
from app.domains.chat.service.notify_tier import plain_send_pushes
from app.domains.chat.service.threads import is_host, name_of, one_to_one, require_member, standing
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
from app.domains.connections.service.connections import is_connected
from app.domains.notifications.service.outbox import enqueue
from app.domains.notifications.types import NotificationInput
from app.domains.students.service.blocks import either_blocked, is_blocked
from app.shared.wording import CONNECT_COPY, MESSAGE_COPY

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
    assert provider_id is not None
    if actor["userId"] != convo["providerUserId"] and await is_blocked(db, provider_id, actor["userId"]):
        return {"message": fill(MESSAGE_COPY["cantMessage"], name=coach_name), "reason": "blocked_pair"}
    if convo["mode"] == "announcement" and not await is_host(db, convo, actor["userId"]):
        return {"message": fill(MESSAGE_COPY["announcement"], coach=coach_name), "reason": "announcement"}
    return None


async def send_blocker(db: Db, actor: Actor, convo: Convo, blocks: BlockState | None = None) -> str | None:
    if convo["archivedAt"]:
        return MESSAGE_COPY["archivedChat"]
    if convo["kind"] == "pair":
        b = blocks if blocks is not None else await block_state(db, convo, actor["userId"])
        name = await name_of(db, b["other"])
        if b["mine"]:
            return fill(MESSAGE_COPY["youBlocked"], name=name)
        if b["theirs"]:
            return fill(MESSAGE_COPY["cantMessage"], name=name)
        return None if await is_connected(db, actor["userId"], b["other"]) else fill(CONNECT_COPY["notConnected"], name=name)
    if convo["kind"] == "adult_group":
        if convo["mode"] == "announcement" and actor["userId"] != convo["ownerUserId"]:
            return "Only the group admin can post in this group right now."
        return None
    provider_id = convo["providerId"]
    coach_name = convo["coachName"]
    assert provider_id is not None and coach_name is not None
    if convo["kind"] != "direct":
        block = await group_send_block(db, actor, convo)
        return block["message"] if block else None
    family_user_id = convo["directUserId"]
    assert family_user_id is not None
    coach_side = actor["userId"] == convo["providerUserId"]
    b = blocks if blocks is not None else await block_state(db, convo, actor["userId"])
    if b["mine"]:
        return fill(MESSAGE_COPY["youBlocked"], name=await name_of(db, family_user_id) if coach_side else coach_name)
    if b["theirs"]:
        return fill(MESSAGE_COPY["cantMessage"], name=await name_of(db, family_user_id) if coach_side else coach_name)
    s = await standing(db, provider_id, family_user_id)
    if removed(s):
        if coach_side:
            return fill(MESSAGE_COPY["removedByCoach"], name=await removed_name(db, provider_id, family_user_id))
        return fill(MESSAGE_COPY["removedStudent"], coach=coach_name)
    provider_user_id = convo["providerUserId"]
    assert provider_user_id is not None
    if await is_connected(db, provider_user_id, family_user_id):
        return None
    return fill(CONNECT_COPY["notConnected"], name=await name_of(db, family_user_id) if coach_side else coach_name)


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


async def _answer(flow: SendSpec) -> Message:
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
    )


async def send_message(
    db: Db, actor: Actor, conversation_id: str, body: str, mentions: list[str] | None = None, mention_spans: Any = UNSET, rich: RichSend | None = None
) -> Message:
    convo = await require_member(db, actor, conversation_id)
    blocker = await send_blocker(db, actor, convo)
    if blocker:
        raise fail.forbidden(blocker)
    kind = (
        "contact" if rich is not None and rich.get("contact") is not None else "location" if rich is not None and rich.get("location") is not None else "text"
    )
    if kind != "text" and (len(mentions or []) > 0 or mention_spans is not UNSET):
        raise invalid_mention()
    msg_id = new_id("msg")
    async with tx() as t:
        if one_to_one(convo["kind"]) and mentions:
            raise invalid_mention()
        if one_to_one(convo["kind"]) and mention_spans is not UNSET and not (isinstance(mention_spans, list) and len(mention_spans) == 0):
            raise invalid_mention()
        loc, contact, body = await _rich_content(t, body, rich)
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
        return await _answer(spec)
