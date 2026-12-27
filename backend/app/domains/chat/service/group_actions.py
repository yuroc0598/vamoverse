from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import text
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.ids import new_id, next_message_id
from app.domains.chat.repo import group_actions as repo
from app.domains.chat.service.group_details import GROUP_RECORDS_PAGE, pins_page
from app.domains.chat.service.members import member_label
from app.domains.chat.service.threads import as_coach, one_to_one, require_member_rows
from app.domains.notifications.service.outbox import enqueue
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.types import PinChange, PinsPage


def _preview(body: str) -> str:
    return f"{text.cut(body, 0, 157)}…" if text.length(body) > 160 else body


async def _group_coach(t: Db, actor: Actor, conversation_id: str) -> Any:
    convo = await require_member_rows(t, actor, conversation_id)
    if one_to_one(convo["kind"]):
        raise fail.bad_request(MESSAGE_COPY["onlyGroups"])
    if await repo.ended(t, conversation_id):
        raise fail.forbidden("This group has ended.", {"reason": "group_ended"})
    if convo["kind"] == "adult_group" and actor["userId"] == convo["ownerUserId"]:
        return convo
    return as_coach(convo, actor)


async def _first_pins(db: Db, actor: Actor, conversation_id: str) -> PinsPage:
    return await pins_page(db, conversation_id, {"actor": actor, "viewerHost": True, "owner": True}, None, GROUP_RECORDS_PAGE)


async def announce(db: Db, actor: Actor, conversation_id: str, body: str) -> PinChange:
    async with tx() as t:
        convo = await _group_coach(t, actor, conversation_id)
        message_id = next_message_id()
        announcement_id = new_id("gan")
        pin_id = new_id("gpn")
        await t.query(repo.NEW_MESSAGE, [message_id, conversation_id, actor["userId"], body])
        found = await maybe_one(t, repo.MESSAGE_AT, [message_id])
        assert found is not None
        at = found["at"]
        await t.query(repo.TOUCH_CONVERSATION, [conversation_id])
        await t.query(repo.MARK_READ, [conversation_id, actor["userId"]])
        await t.query(repo.NEW_ANNOUNCEMENT, [announcement_id, conversation_id, actor["userId"], body, message_id, at])
        await t.query(repo.NEW_ANNOUNCEMENT_PIN, [pin_id, conversation_id, announcement_id, body, actor["userId"], at])
        me = await maybe_one(t, repo.SENDER_OF, [conversation_id, actor["userId"]])
        assert me is not None
        recipients = await t.query(repo.ANNOUNCE_RECIPIENTS_SQL, [conversation_id, actor["userId"]])
        link = f"/messages/{conversation_id}"
        for recipient in recipients:
            name = member_label(
                recipient["host"],
                {"mine": False, "host": True, "showName": me["showName"], "alias": me["alias"], "name": actor["displayName"], "photoUrl": me["photoUrl"]},
            )
            await enqueue(
                t,
                {
                    "userId": recipient["userId"],
                    "kind": "message.broadcast",
                    "title": text.fill(MESSAGE_COPY["fromIn"], name=name, title=convo["title"]),
                    "body": _preview(body),
                    "link": link,
                    "dedupeKey": f"msg:{message_id}:{recipient['userId']}",
                    "email": False,
                    "sms": False,
                },
            )
    pins = await _first_pins(db, actor, conversation_id)
    return {"unchanged": False, "pinId": pin_id, "announcementId": announcement_id, "messageId": message_id, "pins": pins}


async def pin_message(db: Db, actor: Actor, conversation_id: str, message_id: str) -> PinChange:
    async with tx() as t:
        await _group_coach(t, actor, conversation_id)
        message = await maybe_one(t, repo.TEXT_MESSAGE, [message_id, conversation_id])
        if message is None:
            raise fail.not_found("Message")
        announcement = await maybe_one(t, repo.ANNOUNCEMENT_OF_MESSAGE, [message_id, conversation_id])
        announcement_id = announcement["id"] if announcement else None
        pin_id = new_id("gpn")
        if announcement is not None:
            rows = await t.query(
                repo.NEW_ANNOUNCEMENT_PIN_QUIET,
                [pin_id, conversation_id, announcement["id"], message["body"], message["authorId"], message["at"], actor["userId"]],
            )
        else:
            rows = await t.query(
                repo.NEW_MESSAGE_PIN, [pin_id, conversation_id, message_id, message["body"], message["authorId"], message["at"], actor["userId"]]
            )
        if rows:
            unchanged: bool = False
            pin: str | None = pin_id
        else:
            existing = await maybe_one(t, repo.EXISTING_PIN, [conversation_id, message_id, announcement_id])
            unchanged = True
            pin = existing["id"] if existing else None
    pins = await _first_pins(db, actor, conversation_id)
    return {"unchanged": unchanged, "pinId": pin, "announcementId": announcement_id, "messageId": message_id, "pins": pins}


async def unpin(db: Db, actor: Actor, conversation_id: str, pin_id: str) -> PinChange:
    async with tx() as t:
        await _group_coach(t, actor, conversation_id)
        gone = await t.query(repo.DELETE_PIN, [pin_id, conversation_id])
        unchanged = not gone
    pins = await _first_pins(db, actor, conversation_id)
    return {"unchanged": unchanged, "pinId": None, "announcementId": None, "messageId": None, "pins": pins}
