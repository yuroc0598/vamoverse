from __future__ import annotations

import importlib
from typing import TYPE_CHECKING, Any

from app.core.db import Db
from app.domains.bookings.service.invite_facts import load_invite_facts
from app.domains.bookings.service.move_cards import get_move_cards
from app.domains.chat.repo import reading as repo
from app.domains.chat.service.broadcasts import broadcast_for_message
from app.domains.chat.service.invite_cards import invite_cards_for
from app.domains.chat.service.threads import kids_visible
from app.domains.chat.types import Convo, MessageBroadcast, MessageRow, MessageUpdate, Shown, ThreadPeerChild, UpdateButton, UpdateButtons
from app.domains.students.service.invite_targets import invite_targets
from app.shared.wording import CHAT_UPDATE_ACTIONS, CHAT_UPDATE_SECOND_ACTIONS

if TYPE_CHECKING:
    from app.domains.students.types import InviteProvider

_INVITE_SUBJECTS = ("booking", "registration")


async def peer_children(db: Db, convo: Convo, viewer_user_id: str, peer_user_id: str | None) -> list[ThreadPeerChild]:
    if not peer_user_id or convo["kind"] != "direct" or not convo["providerId"] or viewer_user_id != convo["providerUserId"]:
        return []
    if not await kids_visible(db, viewer_user_id, peer_user_id):
        return []
    kids = await db.query(repo.PEER_KIDS, [peer_user_id, convo["providerId"]])
    provider: InviteProvider = {"providerId": convo["providerId"] or "", "userId": convo["providerUserId"] or ""}
    out: list[ThreadPeerChild] = []
    for k in kids:
        try:
            t = await invite_targets(db, provider, k["id"])
            invitable = bool(t["private"]["available"]) or len(t["groups"]) > 0 or len(t["events"]) > 0
        except Exception:
            invitable = False
        out.append(ThreadPeerChild(id=k["id"], name=k["name"], invitable=invitable))
    return out


def shown_for(r: MessageRow) -> Shown:
    return Shown(
        mine=r["mine"],
        host=r["host"],
        showName=r["showName"],
        alias=r["alias"],
        name=r["name"] if r["name"] is not None else "",
        username=r["username"],
        photoUrl=r["photoUrl"],
    )


def row_face_ok(direct: bool, r: MessageRow, authorized_peers: set[str]) -> bool:
    return not direct or r["mine"] or (r["senderUserId"] is not None and r["senderUserId"] in authorized_peers)


async def broadcast_marks(db: Db, conversation_id: str, rows: list[MessageRow]) -> dict[str, Any]:
    marks: dict[str, Any] = {}
    for r in rows:
        if r["mine"] and r["kind"] == "text":
            found = await broadcast_for_message(db, conversation_id, r["id"])
            if found:
                marks[r["id"]] = found
    return marks


def broadcast_mark_for(marks: dict[str, Any], message_id: str) -> MessageBroadcast | None:
    found = marks.get(message_id)
    if not found:
        return None
    return {"id": found["broadcastId"], "deleted": found["deleted"], "current": found["current"]}


async def change_cards_for(db: Db, user_id: str, rows: list[MessageRow]) -> dict[tuple[str, str], Any]:
    wanted = [r for r in rows if r["subjectType"] == "change" and r["subjectId"]]
    if not wanted:
        return {}
    convos = list(dict.fromkeys(r["conversationId"] for r in wanted))
    fams = {r["id"]: r["directUserId"] for r in await db.query(repo.DIRECT_FAMILIES, [convos])}
    by_scope: dict[str | None, list[MessageRow]] = {}
    for r in wanted:
        by_scope.setdefault(fams.get(r["conversationId"]), []).append(r)
    out: dict[tuple[str, str], Any] = {}
    for scope, scoped in by_scope.items():
        ids = list(dict.fromkeys(r["subjectId"] for r in scoped if r["subjectId"]))
        cards = await get_move_cards(db, ids, user_id, scope)
        for r in scoped:
            if r["subjectId"] and r["subjectId"] in cards:
                out[(r["conversationId"], r["subjectId"])] = cards[r["subjectId"]]
    return out


CardsForRead = tuple[dict[tuple[str, str], Any], dict[str, Any], dict[str, Any], dict[str, Any], dict[str, Any]]


async def update_cards_for(db: Db, user_id: str, rows: list[MessageRow]) -> CardsForRead:
    refs = list(dict.fromkeys(r["subjectId"] for r in rows if r["updateKind"] == "invite" and r["subjectId"] and r["subjectType"] in _INVITE_SUBJECTS))
    invites = await invite_cards_for(db, user_id, refs, load_invite_facts, dict.fromkeys(refs, True)) if refs else {}
    return (
        await change_cards_for(db, user_id, rows),
        invites,
        await join_cards_for(db, rows),
        await lesson_cards_for(db, rows),
        await cohost_cards_for(db, user_id, rows),
    )


async def cards_for_read(db: Db, user_id: str, rows: list[MessageRow]) -> dict[str, Any]:
    changes, invites, joins, lessons, cohosts = await update_cards_for(db, user_id, rows)
    return {"changes": changes, "invites": invites, "joins": joins, "lessons": lessons, "cohosts": cohosts}


async def cohost_cards_for(db: Db, user_id: str, rows: list[MessageRow]) -> dict[str, Any]:
    try:
        cards = importlib.import_module("app.domains.events.service.cohost_invites").cards
    except ImportError:
        return {}
    wanted = [r for r in rows if r["updateKind"] == "cohost_invite" and r["subjectType"] == "invite" and r["subjectId"]]
    ids = list(dict.fromkeys(r["subjectId"] for r in wanted if r["subjectId"]))
    if not ids:
        return {}
    found = await cards(db, ids, user_id)
    by_host = {c["hostId"]: c for c in found}
    out = {}
    for r in wanted:
        card = by_host.get(r["subjectId"] or "")
        if card is None:
            continue
        inviter = card.get("inviter") or {}
        out[r["id"]] = {**card, "side": "sent" if user_id == inviter.get("userId") else "received"}
    return out


async def lesson_cards_for(db: Db, rows: list[MessageRow]) -> dict[str, Any]:
    try:
        from app.domains.bookings.service.lesson_requests import read_lesson_card  # type: ignore[attr-defined]
    except ImportError:
        return {}
    wanted = [r for r in rows if r["updateKind"] == "lesson_request" and r["subjectType"] == "lesson_request" and r["subjectId"]]
    newest: dict[str, Any] = {}
    for r in wanted:
        key = r["subjectId"] or ""
        prev = newest.get(key)
        if prev is None or (r["createdAt"], r["id"]) > (prev["createdAt"], prev["id"]):
            newest[key] = r
    out: dict[str, Any] = {}
    for r in newest.values():
        assert r["subjectId"] is not None
        try:
            out[r["id"]] = await read_lesson_card(db, r["subjectId"], "coach" if r["audience"] == "coach" else "family")  # type: ignore[arg-type]
        except Exception as error:
            if getattr(error, "code", None) != "not_found":
                raise
    return out


async def join_cards_for(db: Db, rows: list[MessageRow]) -> dict[str, Any]:
    try:
        from app.domains.bookings.service.requests import read_join_cards  # type: ignore[attr-defined]
    except ImportError:
        return {}
    wanted = [r for r in rows if r["updateKind"] == "join_request" and r["subjectType"] == "booking" and r["subjectId"]]
    out: dict[str, Any] = {}
    for viewer, ids in (
        ("coach", [r["subjectId"] for r in wanted if r["audience"] == "coach"]),
        ("family", [r["subjectId"] for r in wanted if r["audience"] != "coach"]),
    ):
        unique = list(dict.fromkeys(i for i in ids if i))
        if unique:
            out.update(await read_join_cards(db, unique, viewer))  # type: ignore[arg-type]
    return out


def row_update(
    r: MessageRow,
    buttons: dict[str, UpdateButtons],
    pay_ids: dict[str, str | None],
    invite_states: dict[str, Any],
    invite_kinds: dict[str, Any],
    cards: dict[str, dict[Any, Any] | None] | None = None,
) -> MessageUpdate | None:
    if r["kind"] != "update" or not r["updateKind"] or not r["updateTitle"]:
        return None
    changes = (cards or {}).get("changes")
    invites = (cards or {}).get("invites")
    joins = (cards or {}).get("joins")
    lessons = (cards or {}).get("lessons")
    cohosts = (cards or {}).get("cohosts")
    fallback_action = CHAT_UPDATE_ACTIONS.get(r["updateKind"])
    fallback_second = CHAT_UPDATE_SECOND_ACTIONS.get(r["updateKind"])
    found: UpdateButtons = buttons.get(r["id"]) or UpdateButtons(
        action=UpdateButton(label=fallback_action["label"], path=fallback_action["path"]) if fallback_action else None,
        secondAction=UpdateButton(label=fallback_second["label"], path=fallback_second["path"]) if fallback_second else None,
    )
    return {
        "kind": r["updateKind"],
        "title": r["updateTitle"],
        "detail": r.get("updateDetail"),
        "bookingId": r["subjectId"] if r["subjectType"] == "booking" else None,
        "registrationId": r["subjectId"] if r["subjectType"] == "registration" else None,
        "paymentId": pay_ids.get(r["id"]),
        "inviteState": invite_states.get(r["id"]),
        "inviteKind": invite_kinds.get(r["id"]) if r["updateKind"] == "invite" else None,
        "invite": invites.get(r["subjectId"]) if invites and r["updateKind"] == "invite" and r["subjectId"] else None,
        "change": changes.get((r["conversationId"], r["subjectId"])) if changes and r["subjectType"] == "change" and r["subjectId"] else None,
        "join": joins.get(r["subjectId"]) if joins is not None and r["updateKind"] == "join_request" and r["subjectId"] else None,
        "lessonRequest": lessons.get(r["id"]) if lessons is not None and r["updateKind"] == "lesson_request" else None,
        "cohostInvite": cohosts.get(r["id"]) if cohosts is not None and r["updateKind"] == "cohost_invite" else None,
        **found,
    }
