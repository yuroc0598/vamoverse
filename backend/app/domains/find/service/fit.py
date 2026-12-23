from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime
from typing import TYPE_CHECKING, Literal

from app.core.db import Db, maybe_one
from app.domains.bookings.service.eligibility import check_eligibility
from app.domains.events.service.events import get_event_row
from app.domains.events.service.views import eligibility_for, limits_for, list_options
from app.domains.find.repo import find as repo
from app.shared.time_display import zoned_parts

if TYPE_CHECKING:
    from app.domains.accounts.types import Player
    from app.domains.events.types import EventCard
    from app.domains.schedule.types import SessionView


def time_of_day(hour: int) -> str:
    return "morning" if hour < 12 else "afternoon" if hour < 17 else "evening"


def fits_when(at: datetime, time_zone: str, days: Sequence[int] | None, times: Sequence[str] | None) -> bool:
    parts = zoned_parts(at, time_zone)
    hour = int(str(parts["time"])[:2])
    return (not days or parts["weekday"] in days) and (not times or time_of_day(hour) in times)


async def fit(db: Db, session: SessionView, player: Player | None) -> Literal["fits", "needsOk", "no"]:
    if player is None:
        return "fits"
    same_gender = 0
    if session.get("discipline") == "mixed_doubles" and player.get("gender"):
        row = await maybe_one(db, repo.MIXED_DOUBLES_COUNT_SQL, [session["id"], player["gender"]])
        same_gender = (row or {}).get("n", 0)
    result = check_eligibility(session, player, same_gender)
    if not result.get("ok"):
        return "no"
    return "needsOk" if result.get("needsApproval") else "fits"


async def event_fit(db: Db, card: EventCard, player: Player | None, at: datetime | None = None) -> Literal["fits", "needsOk", "no"]:
    if player is None:
        return "fits"
    row = await get_event_row(db, card["id"])
    if row is None:
        return "no"
    options = await list_options(db, row, None, None, at)
    start_date = card.get("startDate")
    age_on_date = f"{start_date[:4]}-12-31" if row["kind"] == "match" and start_date else start_date
    what = "division" if row["kind"] == "match" else "camp"
    fits = any(
        eligibility_for(
            limits_for(row, option),
            player,
            options={
                "age_on_date": age_on_date,
                "seats_left": max(1, option["seatsLeft"] or 0),
                "is_open": True,
                "already_registered": False,
                "what": what,
            },
        )["eligible"]
        for option in options
    )
    return "fits" if fits else "no"
