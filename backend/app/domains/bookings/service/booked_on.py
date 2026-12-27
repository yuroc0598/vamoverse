from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.domains.bookings.repo import booked_on as repo

if TYPE_CHECKING:
    from app.domains.bookings.types import BookedPlayer, EventBooked, RegisteredPlayer, SessionBooked


async def booked_on(db: Db, session_ids: list[str], viewer_user_id: str) -> list[SessionBooked]:
    by_session: dict[str, SessionBooked] = {sid: {"sessionId": sid, "players": []} for sid in session_ids}
    if not session_ids:
        return []
    for r in await db.query(repo.BOOKED_ON, [session_ids]):
        entry = by_session.get(r["sessionId"])
        if entry is None:
            continue
        player: BookedPlayer = {
            "bookingId": r["bookingId"],
            "playerId": r["playerId"],
            "playerName": r["playerName"],
            "junior": r["junior"],
            "status": r["status"],
        }
        if viewer_user_id and r["providerUserId"] == viewer_user_id:
            player["playerUserId"] = r["playerUserId"]
            player["guardianUserId"] = r["guardianUserId"]
            player["guardianName"] = r["guardianName"]
        entry["players"].append(player)
    return [by_session[sid] for sid in session_ids]


async def event_booked_on(db: Db, event_ids: list[str], viewer_user_id: str) -> list[EventBooked]:
    by_event: dict[str, EventBooked] = {eid: {"eventId": eid, "players": []} for eid in event_ids}
    if not event_ids:
        return []
    for r in await db.query(repo.BOOKED_ON_EVENTS, [event_ids, viewer_user_id]):
        entry = by_event.get(r["eventId"])
        if entry is None:
            continue
        player: RegisteredPlayer = {
            "registrationId": r["registrationId"],
            "playerId": r["playerId"],
            "playerName": r["playerName"],
            "junior": r["junior"],
            "status": r["status"],
        }
        if r["viewerIsHost"]:
            player["playerUserId"] = r["playerUserId"]
            player["guardianUserId"] = r["guardianUserId"]
            player["guardianName"] = r["guardianName"]
        entry["players"].append(player)
    return [by_event[eid] for eid in event_ids]
