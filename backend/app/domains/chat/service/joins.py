from __future__ import annotations

from datetime import datetime
from typing import Any

from app.core import clock
from app.core.db import Db, maybe_one
from app.domains.chat.repo import joins as repo
from app.domains.chat.service.invite_lines import plain_title
from app.domains.chat.service.threads import direct_thread
from app.domains.chat.service.updates import post_update
from app.domains.chat.types import PostUpdateInput
from app.shared.names import first_name
from app.shared.time_base import parse, zone_info


def _day(starts: datetime | str, tz: str) -> str:
    return parse(starts).astimezone(zone_info(tz)).strftime("%a, %b %-d")


def _transition(row: dict[str, Any]) -> str | None:
    status = row["status"]
    if status == "requested":
        if row["sessionStatus"] != "scheduled" or clock.ms(row["startsAt"]) <= clock.ms(clock.business_now()):
            return None
        return "ask"
    if status in ("confirmed", "offered"):
        return "accepted"
    if status == "waitlisted":
        return "waitlisted"
    if status == "declined":
        return "declined"
    if status == "withdrawn":
        return "withdrawn"
    return None


def _sentences(row: dict[str, Any], transition: str) -> tuple[str, dict[str, str]]:
    coach = first_name(row["coachName"])
    family_first = first_name(row["familyName"])
    child = row["player_user"] != row["familyUserId"]
    kid = f" for {first_name(row['playerName'])}" if child else ""
    klass, when = plain_title(row["title"]), f" on {_day(row['startsAt'], row['timezone'])}"
    if transition == "ask":
        return "family", {"asker": row["familyName"], "verb": "asked to join", "item": klass, "itemSelf": klass, "tail": kid, "askerId": row["familyUserId"]}
    if transition == "waitlisted":
        who = first_name(row["playerName"]) if child else family_first
        item = f"{who} on the waitlist for {klass}"
        item_self = item if child else f"you on the waitlist for {klass}"
        params = {"asker": coach, "verb": "put", "item": item, "itemSelf": item_self, "tail": when, "askerId": row["coachUserId"]}
        return "coach", params
    verb = {"accepted": "accepted", "declined": "declined", "withdrawn": "took"}[transition]
    if transition == "withdrawn":
        item = f"the request{kid} to join {klass}{when}"
        return "family", {"asker": family_first, "verb": verb, "item": item, "itemSelf": item, "tail": " back", "askerId": row["familyUserId"]}
    item = f"{family_first}’s request{kid} to join {klass}"
    return "coach", {"asker": coach, "verb": verb, "item": item, "itemSelf": f"your request{kid} to join {klass}", "tail": when, "askerId": row["coachUserId"]}


async def post_join(t: Db, request_id: str) -> dict[str, list[str]]:
    row = await maybe_one(t, repo.JOIN_REQUEST, [request_id])
    if row is None:
        return {"chats": []}
    transition = _transition(row)
    if transition is None:
        return {"chats": []}
    actor, params = _sentences(row, transition)
    thread_id = await direct_thread(t, row["providerId"], row["familyUserId"])
    if thread_id is None:
        return {"chats": []}
    payload: PostUpdateInput = {
        "kind": "join_request",
        "eventKey": f"join_request:{request_id}:{transition}",
        "actor": actor,  # type: ignore[typeddict-item]
        "target": {"direct": {"providerId": row["providerId"], "familyUserId": row["familyUserId"]}},
        "params": params,
        "subject": {"type": "booking", "id": request_id},
    }
    await post_update(t, payload)
    return {"chats": [thread_id]}
