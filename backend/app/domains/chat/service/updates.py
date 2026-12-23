from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any, Literal

from app.core import text
from app.core.db import Db, maybe_one
from app.core.ids import new_id
from app.domains.chat.repo import updates as repo
from app.domains.chat.service.threads import sync_member_rows
from app.shared.wording import CHAT_UPDATE_COPY, CHAT_UPDATE_GROUP_FORBIDDEN

if TYPE_CHECKING:
    from app.domains.chat.types import PostUpdateInput, PostUpdateResult, RenderedUpdate, ResolvedThread, UpdateAudience, UpdateTarget
    from app.shared.types import ChatUpdateActor

ChatUpdateKind = Literal[
    "booking_confirmed",
    "booking_moved",
    "booking_cancelled",
    "invite",
    "payment_remind",
    "payment_sent",
    "payment_received",
    "dispute",
    "refund",
    "waitlist",
    "lesson_moved",
    "court_changed",
    "lesson_cancelled",
    "camp_day_cancelled",
    "camp_day_plan",
]

_UPDATE = "update"


UPDATE_VALUE_MAX = 160

UPDATE_BODY_MAX = 600

_EVENT_KEY = re.compile(r"\A([a-z_]+):([A-Za-z0-9_.-]{1,100}):([A-Za-z0-9_.-]{1,60})\Z", re.ASCII)
_SUBJECT_ID = re.compile(r"\A[A-Za-z0-9_.-]{1,100}\Z", re.ASCII)
_CONTROL = re.compile("[\x00-\x1f\x7f  ]")


def _fill(template: str, params: dict[str, str]) -> str:
    return re.sub(r"\{(\w+)\}", lambda m: params.get(m.group(1), ""), template, flags=re.ASCII)


def render_update(
    kind: ChatUpdateKind,
    actor: ChatUpdateActor,
    params: dict[str, str],
) -> RenderedUpdate:
    definition = CHAT_UPDATE_COPY[kind]
    if actor not in definition["actors"]:
        raise ValueError(f"{_UPDATE} {kind} cannot be posted by {actor}")
    too_long = [key for key, value in params.items() if not isinstance(value, str) or text.length(value) > UPDATE_VALUE_MAX or _CONTROL.search(value)]
    if too_long:
        raise ValueError(f"{_UPDATE} {kind} has unusable values for {', '.join(too_long)}")
    missing = [key for key in definition["required"] if not text.trim(params.get(key) or "")]
    if missing:
        raise ValueError(f"{_UPDATE} {kind} needs {', '.join(missing)}")
    allowed = {*definition["required"], *definition.get("optional", {})}
    extra = [key for key in params if key not in allowed]
    if extra:
        raise ValueError(f"{_UPDATE} {kind} does not take {', '.join(extra)}")
    if definition["scope"] == "group":
        banned = [key for key in CHAT_UPDATE_GROUP_FORBIDDEN if key in params]
        if banned:
            raise ValueError(f"group update {kind} cannot carry {', '.join(banned)}")
        if any("$" in value for value in params.values()):
            raise ValueError(f"group update {kind} cannot carry money")
    filled = {**(definition.get("optional") or {}), **params}
    invite_cancel = (
        {"text": "{coach} cancelled the invite.", "self": "You cancelled the invite."} if kind == "invite" and filled.get("state") == "cancelled" else None
    )

    def line(audience: UpdateAudience) -> str | None:
        copy = definition[audience]
        if not copy:
            return None
        base = invite_cancel or copy
        mine = (audience == "coach" and actor == "coach") or (audience == "others" and actor == "family")
        return _fill(base["self"] if mine and base.get("self") else base["text"], filled)

    out: RenderedUpdate = {
        "title": text.trim(params["headline"]) if text.trim(params.get("headline") or "") else definition["title"],
        "coach": line("coach"),
        "others": line("others"),
    }
    if any(rendered is not None and (text.length(rendered) < 1 or text.length(rendered) > UPDATE_BODY_MAX) for rendered in (out["coach"], out["others"])):
        raise ValueError(f"{_UPDATE} {kind} renders outside the allowed length")
    return out


async def _resolve_thread(t: Db, target: UpdateTarget) -> ResolvedThread:
    if "direct" in target:
        row: Any = await maybe_one(t, repo.DIRECT_THREAD, [target["direct"]["providerId"], target["direct"]["familyUserId"]])
        if not row:
            return {"thread": None, "recipientUsers": {"coach": None, "others": None}, "blocked": False}
        blocked = bool(
            await maybe_one(t, repo.DIRECT_BLOCKED, [target["direct"]["providerId"], target["direct"]["familyUserId"], row["providerUserId"]]),
        )
        return {
            "thread": {"id": row["id"], "providerUserId": row["providerUserId"], "kind": "direct"},
            "recipientUsers": {"coach": row["providerUserId"], "others": target["direct"]["familyUserId"]},
            "blocked": blocked,
        }
    row: Any = await maybe_one(t, repo.GROUP_ROW, [target["conversationId"]])
    return {
        "thread": {"id": row["id"], "providerUserId": row["providerUserId"] if row["providerUserId"] is not None else "", "kind": row["kind"]} if row else None,
        "recipientUsers": {"coach": None, "others": None},
        "blocked": False,
    }


async def _member_exists(t: Db, conversation_id: str, audience: UpdateAudience, user_id: str | None) -> bool:
    if user_id:
        return bool(await maybe_one(t, repo.MEMBER_DIRECT, [conversation_id, user_id]))
    return bool(await maybe_one(t, repo.MEMBER_AUDIENCE, [conversation_id, audience]))


async def _reachable(t: Db, conversation_id: str, user_id: str) -> bool:
    return bool(await maybe_one(t, repo.REACHABLE, [conversation_id, user_id]))


async def post_update(t: Db, update: PostUpdateInput) -> PostUpdateResult:
    definition = CHAT_UPDATE_COPY[update["kind"]]
    key = _EVENT_KEY.match(update["eventKey"])
    if not key or key.group(1) != update["kind"] or key.group(2) != update["subject"]["id"] or not _SUBJECT_ID.match(update["subject"]["id"]):
        raise ValueError(f"{_UPDATE} {update['kind']} needs an eventKey of the form {update['kind']}:<subject id>:<transition id>")
    wants_direct = "direct" in update["target"]
    if (definition["scope"] == "direct") != wants_direct:
        raise ValueError(f"{_UPDATE} {update['kind']} cannot target a {'direct' if wants_direct else 'group'} thread")
    if update.get("recipients") is not None and definition["scope"] != "group":
        raise ValueError(f"{_UPDATE} {update['kind']} cannot take recipients")
    if update.get("recipients") is None and definition["scope"] == "group":
        raise ValueError(f"{_UPDATE} {update['kind']} needs an explicit recipient list")
    copy = render_update(update["kind"], update["actor"], update["params"])
    resolved = await _resolve_thread(t, update["target"])
    thread = resolved["thread"]
    recipient_users = resolved["recipientUsers"]
    if not thread:
        return {"posted": [], "skipped": "no_thread"}
    if definition["scope"] == "direct":
        if thread["kind"] != "direct":
            raise ValueError(f"{_UPDATE} {update['kind']} cannot target a {thread['kind']} thread")
    elif thread["kind"] not in ("offering", "event", "group"):
        raise ValueError(f"{_UPDATE} {update['kind']} cannot target a {thread['kind']} thread")
    if resolved["blocked"]:
        return {"posted": [], "skipped": "blocked"}
    posted: list[UpdateAudience] = []

    async def insert(audience: UpdateAudience, body: str, recipient: str | None) -> bool:
        return (
            len(
                await t.query(
                    repo.INSERT_UPDATE,
                    [
                        new_id("msg"),
                        thread["id"],
                        body,
                        update["kind"],
                        audience,
                        recipient,
                        update["eventKey"],
                        copy["title"],
                        update["subject"]["type"],
                        update["subject"]["id"],
                    ],
                )
            )
            > 0
        )

    for audience in ("coach", "others"):
        body = copy[audience]
        if not body:
            continue
        recipients = update.get("recipients")
        if audience == "others" and isinstance(recipients, list):
            any_posted = False
            await sync_member_rows(t, thread["id"], thread["kind"])
            for user_id in dict.fromkeys(recipients):
                if await _reachable(t, thread["id"], user_id) and await insert("others", body, user_id):
                    any_posted = True
            if any_posted:
                posted.append("others")
            continue
        if not await _member_exists(t, thread["id"], audience, recipient_users[audience]):
            continue
        if await insert(audience, body, recipient_users[audience]):
            posted.append(audience)
    return {"posted": posted, "skipped": None if posted else "no_member"}
