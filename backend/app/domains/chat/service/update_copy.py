from __future__ import annotations

import re
from typing import Any

from app.core import text
from app.shared.wording import CHAT_UPDATE_COPY

_BREAKS = re.compile("[\x00-\x1f\x7f\u2028\u2029]+")

MY_UPDATE_COPY: dict[str, Any] = {
    "change_request": {
        "scope": "both",
        "title": "Change request",
        "actors": ["coach", "family"],
        "required": ["asker", "verb", "item", "itemSelf", "tail", "askerId"],
        "optional": {"headline": "", "detail": ""},
        "selfId": "askerId",
        "coach": {"text": "{asker} {verb} {item} {tail}.", "self": "You {verb} {item} {tail}."},
        "others": {"text": "{asker} {verb} {itemSelf} {tail}.", "self": "You {verb} {itemSelf} {tail}."},
    },
    "change_answer": {
        "scope": "both",
        "title": "Answer",
        "actors": ["coach", "family"],
        "required": ["who", "answer", "answerSelf", "whoId"],
        "optional": {"headline": "", "bookingId": "", "sessionId": ""},
        "selfId": "whoId",
        "coach": {"text": "{who} {answer}.", "self": "You {answerSelf}."},
        "others": {"text": "{who} {answer}.", "self": "You {answerSelf}."},
    },
    "camp_cancelled": {
        "scope": "direct",
        "title": "Camp cancelled",
        "actors": ["coach"],
        "required": ["camp"],
        "optional": {"headline": ""},
        "coach": {"text": "{camp} was cancelled. No days remain."},
        "others": {"text": "{camp} was cancelled. No days remain."},
    },
    "change_ended": {
        "scope": "direct",
        "title": "Request ended",
        "actors": ["coach"],
        "required": ["text"],
        "optional": {"headline": ""},
        "coach": {"text": "{text}"},
        "others": {"text": "{text}"},
    },
    "booking_cancelled_family": {
        "scope": "direct",
        "title": "Lesson cancelled",
        "actors": ["family"],
        "required": ["who", "item", "itemSelf", "when", "whoId"],
        "optional": {"headline": "", "detail": ""},
        "selfId": "whoId",
        "coach": {"text": "{who} cancelled {item} on {when}."},
        "others": {"text": "{who} cancelled {item} on {when}.", "self": "You cancelled {itemSelf} on {when}."},
    },
    "pack_bought": {
        "scope": "direct",
        "title": "Pack bought",
        "actors": ["family"],
        "required": ["who", "item", "whoId"],
        "optional": {"headline": ""},
        "selfId": "whoId",
        "coach": {"text": "{who} bought {item}."},
        "others": {"text": "{who} bought {item}.", "self": "You bought {item}."},
    },
    "pack_bought_cash": {
        "scope": "direct",
        "title": "Pack bought",
        "actors": ["family"],
        "required": ["who", "item", "amount", "whoId"],
        "optional": {"headline": ""},
        "selfId": "whoId",
        "coach": {"text": "{who} bought {item} and pays {amount} in cash."},
        "others": {
            "text": "{who} bought {item} and pays {amount} in cash.",
            "self": "You bought {item} and pay {amount} in cash.",
        },
    },
    "waitlist_left": {
        "scope": "direct",
        "title": "Left the waitlist",
        "actors": ["family"],
        "required": ["who", "item", "day", "whoId"],
        "optional": {"headline": "", "kid": ""},
        "selfId": "whoId",
        "coach": {"text": "{who} left the waitlist for {item} on {day}."},
        "others": {"text": "{who} left the waitlist for {item} on {day}.", "self": "You left the waitlist for {item} on {day}."},
    },
    "join_request": {
        "scope": "direct",
        "title": "Join request",
        "actors": ["coach", "family"],
        "required": ["asker", "verb", "item", "itemSelf", "askerId"],
        "optional": {"headline": "", "tail": ""},
        "selfId": "askerId",
        "coach": {"text": "{asker} {verb} {item}{tail}.", "self": "You {verb} {item}{tail}."},
        "others": {"text": "{asker} {verb} {itemSelf}{tail}.", "self": "You {verb} {itemSelf}{tail}."},
    },
    "lesson_request": {
        "scope": "direct",
        "title": "Lesson request",
        "actors": ["coach", "family"],
        "required": ["asker", "verb", "item", "itemSelf", "askerId"],
        "optional": {"headline": "", "tail": ""},
        "selfId": "askerId",
        "coach": {"text": "{asker} {verb} {item}{tail}.", "self": "You {verb} {item}{tail}."},
        "others": {"text": "{asker} {verb} {itemSelf}{tail}.", "self": "You {verb} {itemSelf}{tail}."},
    },
    "cohost_invite": {
        "scope": "direct",
        "title": "Co-host invite",
        "actors": ["coach"],
        "required": ["inviter", "invitee", "title", "inviterId", "inviteeId"],
        "optional": {"headline": "", "swapped": ""},
        "coach": {"text": "{inviter} invited {invitee} to co-host {title}.", "self": "You invited {invitee} to co-host {title}."},
        "others": {"text": "{inviter} invites you to co-host {title}."},
    },
    "payment_received": {
        "scope": "direct",
        "title": "Payment",
        "actors": ["coach"],
        "required": ["family", "item", "amount", "coach"],
        "optional": {"headline": ""},
        "coach": {"text": "{coach} got {amount} from {family} for {item}.", "self": "You got {amount} from {family} for {item}."},
        "others": {"text": "{coach} got your {amount} for {item}."},
    },
    "invite_cancelled": {
        "scope": "direct",
        "title": "Invite cancelled",
        "actors": ["coach"],
        "required": ["coach", "when"],
        "optional": {"headline": "", "kid": "", "to": ""},
        "coach": {"text": "{coach} cancelled the invitation for {when}.", "self": "You cancelled the invitation for {when}."},
        "others": {"text": "{coach} cancelled the invitation for {when}."},
    },
    "invite_declined": {
        "scope": "direct",
        "title": "Invite declined",
        "actors": ["family"],
        "required": ["who", "when", "whoId"],
        "optional": {"kid": "", "to": "", "headline": ""},
        "selfId": "whoId",
        "coach": {"text": "{who} declined your invitation for {when}."},
        "others": {"text": "{who} declined your invitation for {when}.", "self": "You declined the invitation for {when}."},
    },
    "invite_reminder": {
        "scope": "direct",
        "title": "Invite reminder",
        "actors": ["coach"],
        "required": ["coach", "family", "item", "day", "answerBy"],
        "optional": {"headline": ""},
        "coach": {
            "text": "{coach} reminded {family} to answer the invite for {item} on {day}.",
            "self": "You reminded {family} to answer the invite for {item} on {day}.",
        },
        "others": {"text": "{coach} is waiting for your answer: {item}, {day}. Answer by {answerBy}."},
    },
    "pay_method_gone": {
        "scope": "direct",
        "title": "Ways to pay",
        "actors": ["coach"],
        "required": ["coach", "methods", "title", "coachTail", "familyTail"],
        "coach": {
            "text": "{coach} no longer takes {methods} for {title}{coachTail}",
            "self": "You no longer take {methods} for {title}{coachTail}",
        },
        "others": {"text": "{coach} no longer takes {methods} for {title}{familyTail}"},
    },
    "camp_took_off": {
        "scope": "direct",
        "title": "Taken off",
        "actors": ["coach"],
        "required": ["coach", "who", "item", "when"],
        "optional": {"headline": "", "detail": ""},
        "coach": {"text": "{coach} took {who} off {item} on {when}.", "self": "You took {who} off {item} on {when}."},
        "others": {"text": "{coach} took {who} off {item} on {when}."},
    },
    "camp_signed_up": {
        "scope": "direct",
        "title": "Signed up",
        "actors": ["family"],
        "required": ["who", "item", "when"],
        "coach": {"text": "{who} signed up for {item} · {when}."},
        "others": {"text": "{who} signed up for {item} · {when}."},
    },
}

UPDATE_COPY: dict[str, Any] = {**CHAT_UPDATE_COPY, **MY_UPDATE_COPY}


def _fill(template: str, params: dict[str, str]) -> str:
    return re.sub(r"\{(\w+)\}", lambda m: params.get(m.group(1), ""), template, flags=re.ASCII)


def fitted(params: dict[str, str], longest: int) -> dict[str, str]:
    lines = {key: _BREAKS.sub(" ", value) if isinstance(value, str) else value for key, value in params.items()}
    return {
        key: f"{text.trim(text.cut(line, 0, longest - 1))}\u2026" if isinstance(line, str) and text.length(line) > longest else line
        for key, line in lines.items()
    }


def audience_forms(kind: str, params: dict[str, str]) -> dict[str, tuple[str | None, str | None]]:
    definition = UPDATE_COPY[kind]
    filled = {**(definition.get("optional") or {}), **params}
    out: dict[str, tuple[str | None, str | None]] = {}
    for audience in ("coach", "others"):
        side = definition[audience]
        if not side:
            out[audience] = (None, None)
        else:
            out[audience] = (_fill(side["text"], filled), _fill(side["self"], filled) if side.get("self") else None)
    return out


def refs_for(kind: str, params: dict[str, str]) -> dict[str, Any] | None:
    if kind not in UPDATE_COPY:
        return None
    persons = []
    for key, value in params.items():
        if len(key) > 2 and key.endswith("Id") and value:
            name = params.get(key[:-2])
            if name:
                person = {"written": name}
                person["playerId" if key.startswith("kid") else "userId"] = value
                persons.append(person)
    out: dict[str, Any] = {"persons": persons} if persons else {}
    if params.get("bookingId"):
        out["booking"] = {"id": params["bookingId"], "sessionId": params.get("sessionId")}
    return out or None
