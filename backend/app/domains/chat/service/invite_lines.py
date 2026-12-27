from __future__ import annotations

import re
from datetime import datetime
from typing import Any

from app.core.db import Db, maybe_one
from app.domains.chat.repo import invite_lines as repo
from app.domains.chat.service import group_events as occasions
from app.domains.chat.service.updates import post_update
from app.domains.chat.types import PostUpdateInput
from app.shared.events_format import event_date_range
from app.shared.names import first_name

_SUFFIX = re.compile(r"\s*\([^)]*\)$")


def plain_title(title: str) -> str:
    return _SUFFIX.sub("", title)


def _when(starts_at: datetime, timezone: str) -> str:
    at = starts_at if isinstance(starts_at, datetime) else datetime.fromisoformat(str(starts_at))
    return f"{occasions.dated(at, timezone)} at {occasions.clock(at, timezone)}"


def _span(days: list[str]) -> str:
    ordered = sorted(days)
    if len(ordered) == 2:
        return f"{event_date_range(ordered[0], ordered[0])} and {event_date_range(ordered[1], ordered[1])}"
    return event_date_range(ordered[0], ordered[-1])


async def _family(t: Db, player_id: str | None, player_name: str, booked_by: str) -> dict[str, Any]:
    rows = await t.query(repo.INVITE_PLAYER, [player_id]) if player_id else []
    p = rows[0] if rows else {}
    family_user_id = p.get("guardian") or p.get("user") or booked_by
    users = await t.query(repo.INVITE_USER, [family_user_id])
    return {
        "familyUserId": family_user_id,
        "familyName": first_name((users[0] if users else {}).get("name") or player_name),
        "kid": first_name(player_name),
        "isJunior": bool(p.get("guardian")),
    }


async def post_invite_cancelled_line(t: Db, booking_id: str) -> bool:
    booking: Any = await maybe_one(t, repo.INVITE_BOOKING, [booking_id])
    if booking is None:
        return False
    sessions = await t.query(repo.INVITE_SESSIONS, [[booking["sessionId"]]])
    if not sessions:
        return False
    session = sessions[0]
    info = await _family(t, booking["playerId"], booking["playerName"], booking["bookedByUserId"])
    params: dict[str, str] = {"coach": first_name(session["providerName"])}
    if session["kind"] in ("private", "hitting"):
        params["when"] = _when(session["startsAt"], session["timezone"])
    else:
        params["when"] = f"{plain_title(session['title'])}, {_when(session['startsAt'], session['timezone'])}"
        params["to"] = "1"
    if info["isJunior"]:
        params["kid"] = info["kid"]
    payload: PostUpdateInput = {
        "kind": "invite_cancelled",
        "eventKey": f"invite_cancelled:{booking['id']}:cancelled",
        "actor": "coach",
        "target": {"direct": {"providerId": booking["providerId"], "familyUserId": info["familyUserId"]}},
        "params": params,
        "subject": {"type": "booking", "id": booking["id"]},
    }
    return len((await post_update(t, payload)).get("posted", [])) > 0


async def post_invite_declined_line(t: Db, booking_id: str, declined_ids: list[str]) -> bool:
    booking: Any = await maybe_one(t, repo.INVITE_BOOKING, [booking_id])
    if booking is None:
        return False
    rows = await t.query(repo.BOOKING_SESSION_IDS, [list(dict.fromkeys(declined_ids)) or [booking_id]])
    sessions = await t.query(repo.INVITE_SESSIONS, [[r["sessionId"] for r in rows]])
    if not sessions:
        return False
    info = await _family(t, booking["playerId"], booking["playerName"], booking["bookedByUserId"])
    params: dict[str, str] = {"who": info["familyName"], "whoId": info["familyUserId"]}
    if info["isJunior"]:
        params["kid"] = info["kid"]
    if len(sessions) > 1:
        ordered = sorted(sessions, key=lambda s: s["startsAt"])
        params["when"] = f"{plain_title(ordered[0]['title'])}, {len(ordered)} dates, {_span([s['day'] for s in ordered])}"
        params["to"] = "1"
    elif sessions[0]["kind"] in ("private", "hitting"):
        params["when"] = _when(sessions[0]["startsAt"], sessions[0]["timezone"])
    else:
        params["when"] = f"{plain_title(sessions[0]['title'])}, {_when(sessions[0]['startsAt'], sessions[0]['timezone'])}"
        params["to"] = "1"
    payload: PostUpdateInput = {
        "kind": "invite_declined",
        "eventKey": f"invite_declined:{booking['id']}:declined",
        "actor": "family",
        "target": {"direct": {"providerId": booking["providerId"], "familyUserId": info["familyUserId"]}},
        "params": params,
        "subject": {"type": "booking", "id": booking["id"]},
    }
    return len((await post_update(t, payload)).get("posted", [])) > 0


async def post_camp_invite_cancelled_line(t: Db, registration_id: str) -> bool:
    row: Any = await maybe_one(t, repo.CAMP_INVITE, [registration_id])
    if row is None or not row["startDate"]:
        return False
    info = await _family(t, row["playerId"], row["playerName"], row["bookedByUserId"])
    payload: PostUpdateInput = {
        "kind": "invite_cancelled",
        "eventKey": f"invite_cancelled:{row['id']}:cancelled",
        "actor": "coach",
        "target": {"direct": {"providerId": row["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "coach": first_name(row["providerName"]),
            "when": f"{plain_title(row['title'])}, {event_date_range(row['startDate'], row['endDate'] or row['startDate'])}",
            "to": "1",
            **({"kid": info["kid"]} if info["isJunior"] else {}),
        },
        "subject": {"type": "registration", "id": row["id"]},
    }
    return len((await post_update(t, payload)).get("posted", [])) > 0


async def post_camp_invite_declined_line(t: Db, registration_id: str) -> bool:
    row: Any = await maybe_one(t, repo.CAMP_INVITE, [registration_id])
    if row is None or not row["startDate"]:
        return False
    info = await _family(t, row["playerId"], row["playerName"], row["bookedByUserId"])
    params: dict[str, str] = {
        "who": info["familyName"],
        "whoId": info["familyUserId"],
        "when": f"{plain_title(row['title'])}, {event_date_range(row['startDate'], row['endDate'] or row['startDate'])}",
        "to": "1",
    }
    if info["isJunior"]:
        params["kid"] = info["kid"]
    payload: PostUpdateInput = {
        "kind": "invite_declined",
        "eventKey": f"invite_declined:{row['id']}:declined",
        "actor": "family",
        "target": {"direct": {"providerId": row["providerId"], "familyUserId": info["familyUserId"]}},
        "params": params,
        "subject": {"type": "registration", "id": row["id"]},
    }
    return len((await post_update(t, payload)).get("posted", [])) > 0
