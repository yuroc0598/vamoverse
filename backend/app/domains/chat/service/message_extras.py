from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import text
from app.core.db import Db
from app.domains.accounts.service.names import child_name_for, reader_names
from app.domains.chat.repo import message_actions as repo
from app.domains.chat.service.members import member_label
from app.domains.chat.service.threads import one_to_one
from app.domains.chat.types import Convo, MessageCan, MessageContact, MessageQuote, MessageReaction, PersonSpan, Shown
from app.shared.names import first_name

if TYPE_CHECKING:
    pass

EMOJI = ("👍", "❤️", "😂", "👏", "🎾", "😮")

QUOTABLE = ("text", "location", "contact")

DELETED_BODY = "Message deleted"


async def quotes_for(db: Db, convo: Convo, viewer_id: str, viewer_host: bool, rows: list[Any]) -> dict[str, MessageQuote]:
    wanted = list(dict.fromkeys(r["quoteOf"] for r in rows if r["quoteOf"]))
    if not wanted:
        return {}
    direct = one_to_one(convo["kind"])
    out: dict[str, MessageQuote] = {}
    for q in await db.query(repo.QUOTES_FOR, [wanted, viewer_id]):
        if q["senderUserId"] is None:
            name = ""
        elif direct or q["mine"]:
            name = q["name"] if q["name"] is not None else ""
        else:
            name = member_label(
                viewer_host,
                Shown(
                    mine=q["mine"], host=False, showName=q["showName"], alias=q["alias"], name=q["name"] or "", username=q["username"], photoUrl=q["photoUrl"]
                ),
            )
        deleted = q["deleted"] is not None
        out[q["id"]] = {"id": q["id"], "name": name, "oneLine": DELETED_BODY if deleted else text.cut(q["body"].split("\n")[0], 0, 140), "deleted": deleted}
    return out


async def reactions_for(db: Db, viewer_id: str, message_ids: list[str]) -> dict[str, list[MessageReaction]]:
    if not message_ids:
        return {}
    grouped: dict[str, dict[str, dict[str, Any]]] = {}
    for r in await db.query(repo.REACTIONS_FOR, [message_ids]):
        slot = grouped.setdefault(r["message_id"], {}).setdefault(r["emoji"], {"count": 0, "mine": False})
        slot["count"] += 1
        if r["user_id"] == viewer_id:
            slot["mine"] = True
    return {
        mid: [MessageReaction(emoji=emoji, count=slot["count"], mine=slot["mine"]) for emoji, slot in sorted(emojis.items())] for mid, emojis in grouped.items()
    }


def can_for(*, mine: bool, kind: str, deleted: bool, writable: bool, may_pin: bool) -> MessageCan:
    user_text = kind in QUOTABLE
    return {
        "quote": user_text and not deleted and writable,
        "react": user_text and not deleted and writable,
        "edit": mine and kind == "text" and not deleted and writable,
        "delete": mine and user_text and not deleted and writable,
        "pin": may_pin and not deleted and writable,
        "report": not mine and user_text and not deleted,
    }


def chat_mode_body(body: str, mine: bool, sender_name: str | None) -> str:
    who = "You" if mine else (first_name(sender_name) if sender_name else "Someone")
    return body.replace("{coach}", who)


type Renames = dict[str, dict[str, str]]
type Lookups = tuple[dict[str, MessageContact], dict[str, list[PersonSpan]]]


async def ref_names(db: Db, reader_id: str, rows: list[Any]) -> Renames:
    wanted_users: set[str] = set()
    wanted_players: set[str] = set()
    for r in rows:
        refs = r["updateRefs"] if isinstance(r, dict) else getattr(r, "updateRefs", None)
        for person in (refs or {}).get("persons", []) if isinstance(refs, dict) else []:
            if person.get("userId"):
                wanted_users.add(person["userId"])
            if person.get("playerId"):
                wanted_players.add(person["playerId"])
    current: dict[str, str] = {}
    if wanted_users:
        found = await reader_names(db, reader_id, sorted(wanted_users))
        for user_id in wanted_users:
            name = (found.get(user_id) or {}).get("name")
            if name:
                current[f"u:{user_id}"] = first_name(name)
    for player_id in sorted(wanted_players):
        name = await child_name_for(db, reader_id, player_id)
        if name:
            current[f"p:{player_id}"] = first_name(name)
    out: dict[str, dict[str, str]] = {}
    for r in rows:
        refs = r["updateRefs"] if isinstance(r, dict) else getattr(r, "updateRefs", None)
        mapping: dict[str, str] = {}
        persons = (refs or {}).get("persons", []) if isinstance(refs, dict) else []
        for person in persons:
            key = f"u:{person['userId']}" if person.get("userId") else f"p:{person.get('playerId')}"
            written = person.get("written")
            namesakes = sum(other.get("written") == written for other in persons)
            if namesakes > 1 and person.get("userId") == reader_id:
                continue
            if written and key in current and current[key]:
                mapping[written] = current[key]
        if mapping:
            out[r["id"]] = mapping
    return out


def substitute(body: str, mapping: dict[str, str]) -> str:
    for written, now in mapping.items():
        if written != now:
            body = body.replace(written, now)
    return body
