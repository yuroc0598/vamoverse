from __future__ import annotations

from typing import Any

from app.core.db import Db, maybe_one
from app.domains.chat.repo import lessons as repo
from app.domains.chat.service.threads import direct_thread
from app.domains.chat.service.updates import post_update
from app.domains.chat.types import PostUpdateInput
from app.domains.students.service.blocks import either_blocked
from app.shared.names import first_name


def _transition(status: str) -> str | None:
    return {
        "requested": "ask",
        "withdrawn": "withdrawn",
        "declined": "declined",
        "waitlisted": "waitlisted",
        "removed": "removed",
        "invited": "invited",
        "accepted": "booked",
    }.get(status)


def _sentences(row: dict[str, Any], transition: str) -> tuple[str, dict[str, str]] | None:
    coach = first_name(row["coachName"])
    family_first = first_name(row["familyName"])
    child = row["player_user"] != row["familyUserId"]
    who = first_name(row["playerName"]) if child else family_first
    noun = "a hitting session" if row["kind"] == "hitting" else "a private lesson"
    if transition == "ask":
        item = f"{noun} for {who}" if child else noun
        return "family", {"asker": row["familyName"], "verb": "asked for", "item": item, "itemSelf": item, "tail": "", "askerId": row["familyUserId"]}
    if transition in ("waitlisted", "removed"):
        verb, prep = ("put", "on") if transition == "waitlisted" else ("took", "off")
        item = f"{who} {prep} the waitlist for {noun}"
        item_self = item if child else f"you {prep} the waitlist for {noun}"
        return "coach", {"asker": coach, "verb": verb, "item": item, "itemSelf": item_self, "tail": "", "askerId": row["coachUserId"]}
    if transition == "withdrawn":
        item = f"the request for {noun} back" if not child else f"the request for {noun} for {who} back"
        return "family", {"asker": family_first, "verb": "took", "item": item, "itemSelf": item, "tail": "", "askerId": row["familyUserId"]}
    if transition == "declined":
        item = f"{family_first}’s request for {noun}" if not child else f"{family_first}’s request for {noun} for {who}"
        item_self = f"your request for {noun}" if not child else f"your request for {noun} for {who}"
        return "coach", {"asker": coach, "verb": "declined", "item": item, "itemSelf": item_self, "tail": "", "askerId": row["coachUserId"]}
    return None


async def post_lesson_request(t: Db, request_id: str) -> dict[str, list[str]]:
    row = await maybe_one(t, repo.LESSON_REQUEST, [request_id])
    if row is None:
        return {"chats": []}
    transition = _transition(row["status"])
    if transition is None:
        return {"chats": []}
    if await either_blocked(t, row["coachUserId"], row["familyUserId"]):
        return {"chats": []}
    made = _sentences(row, transition)
    if made is None:
        return {"chats": []}
    actor, params = made
    thread_id = await direct_thread(t, row["providerId"], row["familyUserId"])
    if thread_id is None:
        return {"chats": []}
    payload: PostUpdateInput = {
        "kind": "lesson_request",
        "eventKey": f"lesson_request:{request_id}:{transition}",
        "actor": actor,  # type: ignore[typeddict-item]
        "target": {"direct": {"providerId": row["providerId"], "familyUserId": row["familyUserId"]}},
        "params": params,
        "subject": {"type": "lesson_request", "id": request_id},
    }
    await post_update(t, payload)
    return {"chats": [thread_id]}
