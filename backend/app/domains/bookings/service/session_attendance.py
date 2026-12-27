from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db
from app.domains.bookings.repo import session_attendance as repo

if TYPE_CHECKING:
    from app.domains.bookings.types import AttendancePlayer, SessionAttendance

CAME = {"attended": True, "no_show": False, "confirmed": None}


async def session_attendance(db: Db, session_ids: list[str]) -> list[SessionAttendance]:
    by_session: dict[str, SessionAttendance] = {sid: {"sessionId": sid, "changeable": False, "players": []} for sid in session_ids}
    if not session_ids:
        return []
    now = clock.ms(clock.business_now())
    seen: set[str] = set()
    for r in await db.query(repo.SESSION_ATTENDANCE, [session_ids]):
        entry = by_session.get(r["sessionId"])
        if entry is None:
            continue
        if r["sessionId"] not in seen:
            seen.add(r["sessionId"])
            entry["changeable"] = r["sessionStatus"] == "scheduled" and clock.ms(r["startsAt"]) <= now
        if r["bookingId"] is None:
            continue
        player: AttendancePlayer = {"playerId": r["playerId"], "name": r["name"], "came": CAME[r["status"]]}
        entry["players"].append(player)
    return [by_session[sid] for sid in session_ids]
