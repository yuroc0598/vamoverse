from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from app.core.db import Db
from app.domains.bookings.repo import move_requests as repo
from app.shared import time as ttime

if TYPE_CHECKING:
    from app.domains.bookings.types import PreviewClash


def clash_title(title: str, capacity: int | None, names: list[str]) -> str:
    if capacity == 1:
        if not names:
            return title
        plural = "s" if len(names) != 1 else ""
        return f"{title} · {len(names)} player{plural} · {', '.join(names)}"
    if capacity is None:
        return title
    return f"{title} · up to {capacity} players"


async def coach_clashes(
    t: Db,
    provider_id: str,
    coach_user_id: str,
    starts: datetime,
    ends: datetime,
    time_zone: str,
    ignore: dict[str, Any] | None = None,
) -> list[PreviewClash]:
    skips = ignore or {}
    rows = await t.query(
        repo.COACH_BUSY,
        [provider_id, skips.get("sessions") or [], skips.get("event"), skips.get("days") or [], starts, ends, coach_user_id],
    )
    skip_offering_id = skips.get("offering")
    session_ids = [r["id"] for r in rows if r["id"] is not None]
    roster = await _roster_names(t, session_ids, coach_user_id) if session_ids else {}
    out: list[PreviewClash] = []
    for row in rows:
        if skip_offering_id is not None and row["offeringId"] == skip_offering_id:
            continue
        names = roster.get(row["id"] or "", []) if row["id"] is not None else []
        out.append(
            {
                "date": str(ttime.zoned_parts(row["startsAt"], time_zone)["date"]),
                "title": clash_title(row["title"], row.get("capacity"), names),
                "startsAt": row["startsAt"],
                "endsAt": row["endsAt"],
            }
        )
    return out


async def _roster_names(t: Db, session_ids: list[str], exclude_user_id: str) -> dict[str, list[str]]:
    found: dict[str, list[str]] = {}
    for row in await t.query(repo.ROSTER_NAMES, [session_ids, exclude_user_id]):
        found.setdefault(row["sessionId"], []).append(row["playerName"])
    return found
