from __future__ import annotations

from typing import Any

from app.core.db import Db, maybe_one
from app.domains.chat.repo import cohost_cards as repo
from app.domains.chat.repo import reading as reading_repo
from app.domains.chat.service.invite_lines import plain_title
from app.domains.chat.service.updates import post_update, resolve_cohost_thread
from app.domains.chat.types import PostUpdateInput, UpdateTarget
from app.shared.names import first_name


async def post_cohost_invite(t: Db, host_id: str, by_user_id: str, to_user_id: str) -> dict[str, list[str]]:
    host: Any = await maybe_one(t, repo.HOST_EVENT_TITLE, [host_id])
    provider: Any = await maybe_one(t, repo.PROVIDER_OF_USER, [by_user_id])
    if host is None or provider is None:
        return {"chats": []}
    names = {r["id"]: r["name"] for r in await t.query(reading_repo.SPAN_NAMES, [[by_user_id, to_user_id]])}
    if by_user_id not in names or to_user_id not in names:
        return {"chats": []}
    if await maybe_one(t, repo.COHOST_POSTED, [host_id]):
        return {"chats": []}
    target: UpdateTarget = {"direct": {"providerId": provider["id"], "familyUserId": to_user_id}}
    preview = await resolve_cohost_thread(t, target)
    params = {
        "inviter": first_name(names[by_user_id]),
        "invitee": first_name(names[to_user_id]),
        "title": plain_title(host["title"]),
        "inviterId": by_user_id,
        "inviteeId": to_user_id,
    }
    if preview["thread"] is not None and preview["thread"]["providerUserId"] != by_user_id:
        params["swapped"] = "1"
    payload: PostUpdateInput = {
        "kind": "cohost_invite",
        "eventKey": f"cohost_invite:{host_id}:invited",
        "actor": "coach",
        "target": target,
        "params": params,
        "subject": {"type": "invite", "id": host_id},
    }
    posted = await post_update(t, payload)
    if not posted.get("posted"):
        return {"chats": []}
    resolved = await resolve_cohost_thread(t, target)
    if resolved["thread"] is None:
        return {"chats": []}
    return {"chats": [resolved["thread"]["id"]]}


def cohost_list_line(card: dict[str, Any], viewer_id: str) -> str | None:
    inviter = card.get("inviter") or {}
    invitee = card.get("invitee") or {}
    mine = viewer_id == inviter.get("userId")
    if not mine and viewer_id != invitee.get("userId"):
        return None
    title = plain_title(card.get("title") or "")
    host = first_name(inviter.get("name") or "")
    guest = first_name(invitee.get("name") or "")
    to_inviter, to_invitee = {
        "open": (f"You invited {guest} to co-host {title}.", f"{host} invited you to co-host {title}."),
        "waiting": (f"{guest} accepted the invitation to co-host {title}.", f"You accepted the invitation to co-host {title}."),
        "accepted": (f"{guest} accepted the invitation to co-host {title}.", f"You accepted the invitation to co-host {title}."),
        "declined": (f"{guest} declined the invitation to co-host {title}.", f"You declined the invitation to co-host {title}."),
        "withdrawn": (f"You took back the invitation to co-host {title}.", f"{host} took back the invitation to co-host {title}."),
        "denied": (f"You didn\u2019t approve {guest} as co-host of {title}.", f"{host} didn\u2019t approve you as co-host of {title}."),
        "taken_off": (f"You took {guest} off as co-host of {title}.", f"{host} took you off as co-host of {title}."),
        "left": (f"{guest} left as co-host of {title}.", f"You left as co-host of {title}."),
        "event_cancelled": (f"{title} was cancelled.", f"{title} was cancelled."),
    }.get(card.get("state") or "", (f"The invitation to co-host {title} is closed.",) * 2)
    return to_inviter if mine else to_invitee
