from __future__ import annotations

from typing import TYPE_CHECKING, Any, cast

from app.core import clock
from app.core.db import Db
from app.core.ids import new_id
from app.domains.bookings.repo import move_requests as repo
from app.domains.bookings.service.move_roster import _insert_dates, hashes_for, roster_players
from app.domains.coaches.service.profile import require_provider
from app.domains.schedule.repo import sessions as sessions_repo

if TYPE_CHECKING:
    from app.domains.bookings.types import MoveDateRow
    from app.domains.schedule.types import SessionView


async def views_of(t: Db, session_ids: list[str]) -> list[SessionView]:
    if not session_ids:
        return []
    return await t.query(f"{sessions_repo.SESSION_SELECT} WHERE s.id = ANY($1) ORDER BY s.starts_at, s.id", [session_ids])


def _place_date(old: SessionView, now: SessionView) -> dict[str, Any]:
    return {
        "id": new_id("mdt"),
        "sessionId": old["id"],
        "dayId": None,
        "changes": ["place"],
        "oldStartsAt": old["startsAt"],
        "oldEndsAt": old["endsAt"],
        "newStartsAt": now["startsAt"],
        "newEndsAt": now["endsAt"],
        "oldCourtId": old["courtId"],
        "newCourtId": now["courtId"],
        "oldPlace": old["locationName"],
        "newPlace": now["locationName"],
    }


async def record_new_place(t: Db, provider_id: str, before: list[SessionView]) -> None:
    after = {one["id"]: one for one in await views_of(t, [one["id"] for one in before])}
    pairs = [(old, after[old["id"]]) for old in before if old["id"] in after]
    dates = cast(
        "list[MoveDateRow]",
        [_place_date(old, now) for old, now in pairs if old["locationName"] and now["locationName"] and old["locationName"] != now["locationName"]],
    )
    asked = await roster_players(t, dates) if dates else []
    if not asked:
        return
    provider = await require_provider(t, provider_id)
    change_id = new_id("chg")
    roster_hash, price_hash = await hashes_for(t, dates, asked)
    kind = "one_on_one" if before[0]["capacity"] == 1 else "class"
    first = min((date["newStartsAt"] for date in dates if date["newStartsAt"] is not None), key=clock.ms)
    await t.query(repo.INSERT_CHANGE, [change_id, kind, "coach", provider["userId"], provider_id, None, None, None, first, None, roster_hash, price_hash, None])
    await _insert_dates(t, change_id, dates, asked)
    for date in dates:
        await t.query(repo.SET_DATE_STATE, [date["id"], "moved"])
    await t.query(repo.TOLD_PENDING, [change_id])
    await t.query(repo.APPLY_CHANGE, [change_id, "applied", "move_now"])
