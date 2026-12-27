from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import TYPE_CHECKING, Any

from app.core.db import Db, maybe_one
from app.domains.bookings.repo import booking_updates as repo
from app.domains.chat.service import threads as threads_svc
from app.domains.chat.service import updates as updates_svc
from app.shared import format as formatmod
from app.shared import time
from app.shared.events_format import short_time
from app.shared.names import first_name
from app.shared.time_display import format_time

if TYPE_CHECKING:
    from app.domains.bookings.types import BookingLite, PartiesInfo
    from app.domains.chat.types import PostUpdateInput, PostUpdateResult


async def _parties(t: Db, booking: BookingLite) -> PartiesInfo:
    rows = await t.query(repo.PARTIES_PLAYER, [booking.get("playerId")]) if booking.get("playerId") else []
    p = rows[0] if rows else None
    family_user_id = (p or {}).get("guardian") or (p or {}).get("user") or booking.get("bookedByUserId")
    users = await t.query(repo.PARTIES_USER, [family_user_id])
    u = users[0] if users else None
    player_name = booking.get("playerName", "")
    return {
        "familyUserId": family_user_id,
        "familyName": first_name((u or {}).get("name") or player_name),
        "kid": first_name(player_name),
        "isJunior": bool((p or {}).get("guardian")),
    }


def several_item(kind: str | None, title: str, kid: str, is_junior: bool) -> str:
    if kind == "private":
        return f"{kid}’s private lessons" if is_junior else "private lessons"
    if kind == "hitting":
        return f"{kid}’s paid hitting" if is_junior else "paid hitting"
    return f"{kid}’s spots in {title}" if is_junior else title


async def _update(t: Db, payload: PostUpdateInput, *, kid_for_juniors_only: bool = False) -> PostUpdateResult:
    direct = (payload.get("target") or {}).get("direct") or {}
    params = dict(payload.get("params") or {})
    if direct.get("familyUserId"):
        params.setdefault("familyId", direct["familyUserId"])
    if direct.get("providerId"):
        coach = await maybe_one(t, repo.PARTIES_COACH, [direct["providerId"]])
        params.setdefault("coachId", (coach or {}).get("user_id") or "")
    subject = payload.get("subject") or {}
    if subject.get("type") == "booking" and subject.get("id"):
        row = await maybe_one(t, repo.BOOKING_PARTY, [subject["id"]])
        if row and row["player_id"]:
            kid = first_name(row["player_name"] or "")
            player = await maybe_one(t, repo.PARTIES_PLAYER, [row["player_id"]])
            junior = bool(player and player["guardian"])
            if not kid_for_juniors_only or junior:
                params.setdefault("kid", kid)
                params.setdefault("kidId", row["player_id"])
            if player and player["guardian"] and kid and params.get("family") == kid:
                params["familyId"] = ""
    payload = {**payload, "params": params}
    return await updates_svc.post_update(t, payload)


async def post_waitlist_update(t: Db, booking: BookingLite, session: Mapping[str, Any], position: int) -> bool:
    info = await _parties(t, booking)
    await threads_svc.direct_thread(t, session["providerId"], info["familyUserId"])
    starts = session["startsAt"] if isinstance(session["startsAt"], datetime) else datetime.fromisoformat(str(session["startsAt"]))
    day = time.format_date_time(starts, session.get("timezone", ""), {"hour": None, "minute": None})
    if session.get("id"):
        [same_date] = await t.query(repo.SIBLING_SESSION_COUNT_SQL, [session["id"]])
        if same_date["n"] > 1:
            day += f" at {short_time(starts, session.get('timezone', ''))}"
    params = {
        "family": info["familyName"],
        "position": str(position),
        "item": session.get("title", ""),
        "day": day,
    }
    if info["isJunior"] and booking.get("playerId"):
        params["kid"] = info["kid"]
        params["kidId"] = booking["playerId"]
    payload: PostUpdateInput = {
        "kind": "waitlist",
        "eventKey": f"waitlist:{booking.get('id')}:spot",
        "actor": "system",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": params,
        "subject": {"type": "booking", "id": booking["id"]},
    }
    r = await _update(t, payload, kid_for_juniors_only=True)
    return len(r.get("posted", [])) > 0


async def post_waitlist_left_update(t: Db, booking: BookingLite, session: Mapping[str, Any], leave_id: str) -> bool:
    info = await _parties(t, booking)
    await threads_svc.direct_thread(t, session["providerId"], info["familyUserId"])
    starts = session["startsAt"] if isinstance(session["startsAt"], datetime) else datetime.fromisoformat(str(session["startsAt"]))
    day = time.format_date_time(starts, session.get("timezone", ""), {"hour": None, "minute": None})
    if session.get("id"):
        [same_date] = await t.query(repo.SIBLING_SESSION_COUNT_SQL, [session["id"]])
        if same_date["n"] > 1:
            day += f" at {short_time(starts, session.get('timezone', ''))}"
    params = {
        "who": info["familyName"],
        "item": session.get("title", ""),
        "day": day,
        "whoId": info["familyUserId"],
    }
    if info["isJunior"] and booking.get("playerId"):
        params["kid"] = info["kid"]
        params["kidId"] = booking["playerId"]
    payload: PostUpdateInput = {
        "kind": "waitlist_left",
        "eventKey": f"waitlist_left:{session['id']}:{leave_id}",
        "actor": "family",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": params,
        "subject": {"type": "session", "id": session["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0


async def post_admit_update(t: Db, booking: BookingLite, session: Mapping[str, Any]) -> bool:
    info = await _parties(t, booking)
    await threads_svc.direct_thread(t, session["providerId"], info["familyUserId"])
    starts = session["startsAt"]
    zone = session.get("timezone", "")
    when = f"{time.format_date_time(starts, zone, {'hour': None, 'minute': None})} at {format_time(starts, zone)}"
    payload: PostUpdateInput = {
        "kind": "admitted",
        "eventKey": f"admitted:{booking.get('id')}:in",
        "actor": "coach",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "kid": info["kid"],
            "item": session.get("title", ""),
            "when": when,
            "amount": formatmod.format_money(session.get("priceCents", 0)),
        },
        "subject": {"type": "booking", "id": booking["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0
