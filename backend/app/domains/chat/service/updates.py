from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any, Literal

from app.core import json as codec
from app.core import text
from app.core.db import Db, maybe_one
from app.core.ids import next_message_id
from app.domains.chat.repo import cohost_cards as cohost_repo
from app.domains.chat.repo import threads as threads_repo
from app.domains.chat.repo import updates as repo
from app.domains.chat.service.threads import direct_thread, one_to_one_thread, sync_member_rows
from app.domains.chat.service.update_copy import UPDATE_COPY, audience_forms, fitted, refs_for
from app.shared.wording import CHAT_UPDATE_GROUP_FORBIDDEN

if TYPE_CHECKING:
    from app.domains.chat.types import PostUpdateInput, PostUpdateResult, RenderedUpdate, ResolvedThread, UpdateAudience, UpdateKind, UpdateTarget
    from app.shared.types import ChatUpdateActor

_UPDATE = "update"


UPDATE_VALUE_MAX = 160

UPDATE_BODY_MAX = 600

_EVENT_KEY = re.compile(r"\A([a-z_]+):([A-Za-z0-9_.-]{1,100}):([A-Za-z0-9_.-]{1,60})\Z", re.ASCII)
_SUBJECT_ID = re.compile(r"\A[A-Za-z0-9_.-]{1,100}\Z", re.ASCII)
_CONTROL = re.compile("[\x00-\x1f\x7f  ]")


def _fill(template: str, params: dict[str, str]) -> str:
    return re.sub(r"\{(\w+)\}", lambda m: params.get(m.group(1), ""), template, flags=re.ASCII)


def _invite_end_copy(kind: str, filled: dict[str, str]) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    cancel_to = None
    if kind == "invite_cancelled" and (filled.get("kid") or filled.get("to")):
        if filled.get("to"):
            other_text = "{coach} cancelled the invitation to {when}."
            self_text = "You cancelled the invitation to {when}."
            if filled.get("kid"):
                other_text = "{coach} cancelled the invitation for {kid} to {when}."
                self_text = "You cancelled the invitation for {kid} to {when}."
        else:
            other_text = "{coach} cancelled the invitation for {kid} for {when}."
            self_text = "You cancelled the invitation for {kid} for {when}."
        cancel_to = {"coach": {"text": other_text, "self": self_text}, "others": {"text": other_text}}
    declined = None
    if kind == "invite_declined" and (filled.get("kid") or filled.get("to")):
        if filled.get("to"):
            coach_text = "{who} declined your invitation to {when}."
            self_text = "You declined the invitation to {when}."
            if filled.get("kid"):
                coach_text = "{who} declined your invitation for {kid} to {when}."
                self_text = "You declined the invitation for {kid} to {when}."
        else:
            coach_text = "{who} declined your invitation for {kid}, {when}."
            self_text = "You declined the invitation for {kid}, {when}."
        declined = {"coach": {"text": coach_text}, "others": {"text": coach_text, "self": self_text}}
    return declined, cancel_to


def _spot_copy(kind: str, filled: dict[str, str]) -> dict[str, Any] | None:
    if kind != "booking_confirmed" or not filled.get("title"):
        return None
    if filled.get("spotKid"):
        return {
            "coach": {"text": "{kid}’s spot in {title} is booked for {when}."},
            "others": {"text": "{kid}’s spot in {title} with {coach} is booked for {when}."},
        }
    return {
        "coach": {"text": "{family}’s spot in {title} is booked for {when}."},
        "others": {"text": "Your spot in {title} with {coach} is booked for {when}."},
    }


def _cohost_swap_copy(kind: str, filled: dict[str, str]) -> dict[str, Any] | None:
    if kind != "cohost_invite" or not filled.get("swapped"):
        return None
    definition = UPDATE_COPY[kind]
    return {
        "coach": {"text": definition["others"]["text"]},
        "others": {"text": definition["coach"]["self"]},
    }


def render_update(
    kind: UpdateKind,
    actor: ChatUpdateActor,
    params: dict[str, str],
) -> RenderedUpdate:
    definition = UPDATE_COPY[kind]
    if actor not in definition["actors"]:
        raise ValueError(f"{_UPDATE} {kind} cannot be posted by {actor}")
    too_long = [key for key, value in params.items() if not isinstance(value, str) or text.length(value) > UPDATE_VALUE_MAX or _CONTROL.search(value)]
    if too_long:
        raise ValueError(f"{_UPDATE} {kind} has unusable values for {', '.join(too_long)}")
    missing = [key for key in definition["required"] if not text.trim(params.get(key) or "")]
    if missing:
        raise ValueError(f"{_UPDATE} {kind} needs {', '.join(missing)}")
    allowed = {*definition["required"], *definition.get("optional", {})}
    extra = [key for key in params if key not in allowed and not key.startswith("kid") and not (len(key) > 2 and key.endswith("Id"))]
    if extra:
        raise ValueError(f"{_UPDATE} {kind} does not take {', '.join(extra)}")
    if definition["scope"] == "group":
        banned = [key for key in CHAT_UPDATE_GROUP_FORBIDDEN if key in params and not (kind == "change_request" and key in ("item", "itemSelf"))]
        if banned:
            raise ValueError(f"group update {kind} cannot carry {', '.join(banned)}")
        if any("$" in value for value in params.values()):
            raise ValueError(f"group update {kind} cannot carry money")
    filled = {**(definition.get("optional") or {}), **params}
    invite_cancel = (
        {"text": "{coach} cancelled this invite.", "self": "You cancelled this invite."} if kind == "invite" and filled.get("state") == "cancelled" else None
    )
    declined, cancel_to = _invite_end_copy(kind, filled)
    spot = _spot_copy(kind, filled)
    swap = _cohost_swap_copy(kind, filled)
    took_off = (
        {
            "coach": {"text": "{who} took {kid} off the waitlist for {item} on {day}."},
            "others": {"text": "{who} took {kid} off the waitlist for {item} on {day}.", "self": "You took {kid} off the waitlist for {item} on {day}."},
        }
        if kind == "waitlist_left" and filled.get("kid")
        else None
    )
    joined_with = None
    if kind == "waitlist" and (filled.get("kid") or filled.get("day")):
        if filled.get("kid"):
            when = f" on {filled['day']}" if filled.get("day") else ""
            joined_with = {
                "coach": {"text": f"{{kid}} is #{{position}} on the waitlist for {{item}}{when}."},
                "others": {"text": f"{{kid}} is #{{position}} on the waitlist for {{item}}{when}."},
            }
        else:
            itself = "You’re #{position} on the waitlist for {item} on {day}."
            joined_with = {"coach": {"text": "{family} is #{position} on the waitlist for {item} on {day}."}, "others": {"text": itself, "self": itself}}

    def line(audience: UpdateAudience) -> str | None:
        copy = definition[audience]
        if not copy:
            return None
        base = (
            (took_off[audience] if took_off else None)
            or (declined[audience] if declined else None)
            or (cancel_to[audience] if cancel_to else None)
            or (spot[audience] if spot else None)
            or (swap[audience] if swap else None)
            or (joined_with[audience] if joined_with else None)
            or invite_cancel
            or copy
        )
        mine = (audience == "coach" and actor == "coach") or (audience == "others" and actor == "family")
        return _fill(base["self"] if mine and base.get("self") else base["text"], filled)

    out: RenderedUpdate = {
        "title": text.trim(params["headline"]) if text.trim(params.get("headline") or "") else definition["title"],
        "coach": line("coach"),
        "others": line("others"),
        "detail": text.trim(filled.get("detail") or "") or None,
    }
    if any(rendered is not None and (text.length(rendered) < 1 or text.length(rendered) > UPDATE_BODY_MAX) for rendered in (out["coach"], out["others"])):
        raise ValueError(f"{_UPDATE} {kind} renders outside the allowed length")
    return out


async def resolve_cohost_thread(t: Db, target: UpdateTarget) -> ResolvedThread:
    none: ResolvedThread = {"thread": None, "recipientUsers": {"coach": None, "others": None}, "blocked": False}
    inviter_provider = target["direct"]["providerId"]
    invitee_user = target["direct"]["familyUserId"]
    names: Any = await maybe_one(t, threads_repo.DIRECT_NAMES, [inviter_provider, invitee_user])
    if names is None:
        return none
    inviter_user = names["providerUserId"]
    invitee_provider: Any = await maybe_one(t, cohost_repo.PROVIDER_OF_USER, [invitee_user])
    invitee_provider_id = invitee_provider["id"] if invitee_provider else None
    directs = await t.query(repo.COHOST_DIRECTS, [inviter_provider, invitee_user, invitee_provider_id, inviter_user])
    pair: Any = await maybe_one(t, repo.PAIR_THREAD_LAST_USED, [inviter_provider, invitee_user])
    cands = [
        {"id": r["id"], "providerUserId": r["providerUserId"], "otherUserId": r["otherUserId"], "lastMessageAt": r["lastMessageAt"], "kind": "direct"}
        for r in directs
    ]
    if pair:
        cands.append(
            {"id": pair["id"], "providerUserId": pair["providerUserId"], "otherUserId": invitee_user, "lastMessageAt": pair["lastMessageAt"], "kind": "pair"}
        )
    if not cands:
        return none
    best = max(cands, key=lambda r: (r["lastMessageAt"] is not None, r["lastMessageAt"] or "", r["id"]))
    blocked = bool(await maybe_one(t, repo.COHOST_BLOCKED, [inviter_provider, invitee_user, invitee_provider_id, inviter_user]))
    return {
        "thread": {"id": best["id"], "providerUserId": best["providerUserId"], "kind": best["kind"]},
        "recipientUsers": {"coach": best["providerUserId"], "others": best["otherUserId"]},
        "blocked": blocked,
    }


async def _resolve_thread(t: Db, target: UpdateTarget, kind: str | None = None) -> ResolvedThread:
    if "direct" in target:
        if kind == "cohost_invite":
            return await resolve_cohost_thread(t, target)
        row: Any = await maybe_one(t, repo.DIRECT_THREAD, [target["direct"]["providerId"], target["direct"]["familyUserId"]])
        used = "direct"
        if not row:
            pair_sql = repo.PAIR_THREAD_LAST_USED if kind == "cohost_invite" else repo.PAIR_THREAD
            row = await maybe_one(t, pair_sql, [target["direct"]["providerId"], target["direct"]["familyUserId"]])
            used = "pair"
        if not row:
            return {"thread": None, "recipientUsers": {"coach": None, "others": None}, "blocked": False}
        blocked = bool(
            await maybe_one(t, repo.DIRECT_BLOCKED, [target["direct"]["providerId"], target["direct"]["familyUserId"], row["providerUserId"]]),
        )
        return {
            "thread": {"id": row["id"], "providerUserId": row["providerUserId"], "kind": used},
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


def _checked(update: PostUpdateInput) -> tuple[dict[str, Any], str, RenderedUpdate, dict[str, Any] | None]:
    definition = UPDATE_COPY[update["kind"]]
    key = _EVENT_KEY.match(update["eventKey"])
    if not key or key.group(1) != update["kind"] or key.group(2) != update["subject"]["id"] or not _SUBJECT_ID.match(update["subject"]["id"]):
        raise ValueError(f"{_UPDATE} {update['kind']} needs an eventKey of the form {update['kind']}:<subject id>:<transition id>")
    wants_direct = "direct" in update["target"]
    scope = "direct" if wants_direct else "group" if definition["scope"] == "both" else definition["scope"]
    if definition["scope"] != "both" and (definition["scope"] == "direct") != wants_direct:
        raise ValueError(f"{_UPDATE} {update['kind']} cannot target a {'direct' if wants_direct else 'group'} thread")
    if update.get("recipients") is not None and scope != "group":
        raise ValueError(f"{_UPDATE} {update['kind']} cannot take recipients")
    if update.get("recipients") is None and scope == "group":
        raise ValueError(f"{_UPDATE} {update['kind']} needs an explicit recipient list")
    copy = render_update(update["kind"], update["actor"], update["params"])
    if scope == "group":
        change_item = update["kind"] == "change_request"
        banned = [name for name in CHAT_UPDATE_GROUP_FORBIDDEN if name in update["params"] and not (change_item and name in ("item", "itemSelf"))]
        if banned:
            raise ValueError(f"group update {update['kind']} cannot carry {', '.join(banned)}")
        if any("$" in (line or "") for line in (copy["coach"], copy["others"])):
            raise ValueError(f"group update {update['kind']} cannot carry money")
    return definition, scope, copy, refs_for(update["kind"], update["params"])


async def _ensure_direct(t: Db, update: PostUpdateInput) -> bool | Literal["blocked"] | None:
    if "direct" not in update["target"] or update["kind"] not in (
        "payment_received",
        "payment_sent",
        "refund",
        "pack_bought",
        "pack_bought_cash",
        "invite",
        "change_request",
        "join_request",
        "cohost_invite",
    ):
        return None
    provider_id = update["target"]["direct"]["providerId"]
    family_id = update["target"]["direct"]["familyUserId"]
    names: Any = await maybe_one(t, threads_repo.DIRECT_NAMES, [provider_id, family_id])
    if names is None or names["providerUserId"] == family_id:
        return None
    if await maybe_one(t, repo.DIRECT_BLOCKED, [provider_id, family_id, names["providerUserId"]]):
        return "blocked"
    if update["kind"] == "cohost_invite":
        await one_to_one_thread(t, names["providerUserId"], family_id)
    else:
        await direct_thread(t, provider_id, family_id)
    return True


async def post_update(t: Db, wanted: PostUpdateInput) -> PostUpdateResult:
    update: PostUpdateInput = {**wanted, "params": fitted(wanted["params"], UPDATE_VALUE_MAX)}
    _definition, scope, copy, refs = _checked(update)
    resolved = await _resolve_thread(t, update["target"], update["kind"])
    thread = resolved["thread"]
    recipient_users = resolved["recipientUsers"]
    if not thread:
        ensured = await _ensure_direct(t, update)
        if ensured == "blocked":
            return {"posted": [], "skipped": "blocked"}
        if not ensured:
            return {"posted": [], "skipped": "no_thread"}
        resolved = await _resolve_thread(t, update["target"], update["kind"])
        thread = resolved["thread"]
        recipient_users = resolved["recipientUsers"]
        if not thread:
            return {"posted": [], "skipped": "no_thread"}
    if scope == "direct":
        if thread["kind"] not in ("direct", "pair"):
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
                        next_message_id(),
                        thread["id"],
                        body,
                        update["kind"],
                        audience,
                        recipient,
                        update["eventKey"],
                        copy["title"],
                        update["subject"]["type"],
                        update["subject"]["id"],
                        codec.text(refs) if refs else None,
                        copy["detail"],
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
            self_key = UPDATE_COPY[update["kind"]].get("selfId")
            forms = audience_forms(update["kind"], update["params"]) if self_key else None
            for user_id in dict.fromkeys(recipients):
                line = body
                if forms:
                    text_form, self_form = forms["others"]
                    line = self_form if self_form and user_id == update["params"].get(self_key) else (text_form or body)
                if await _reachable(t, thread["id"], user_id) and await insert("others", line, user_id):
                    any_posted = True
            if any_posted:
                posted.append("others")
            continue
        if not await _member_exists(t, thread["id"], audience, recipient_users[audience]):
            continue
        if await insert(audience, body, recipient_users[audience]):
            posted.append(audience)
    return {"posted": posted, "skipped": None if posted else "no_member"}
