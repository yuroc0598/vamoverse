from typing import Any

from app.core.db import Db
from app.domains.events.repo import day_move as repo
from app.shared.time import format_date_time

_TIME_LABEL = {"weekday": None, "month": None, "day": None, "hour": "numeric", "minute": None}


async def day_move_info(db: Db, day_id: str, reg_id: str | None = None) -> dict[str, Any]:
    [info] = await db.query(repo.DAY_MOVED_INFO, [day_id])
    moved = bool(info["movedByCoach"])
    if moved and reg_id is not None:
        [mine] = await db.query(repo.FREE_BY_MOVE, [reg_id, day_id])
        moved = bool(mine["free"])
    siblings = await db.query(repo.SIBLING_STARTS, [info["eventId"], info["date"]])
    return {
        "movedByCoach": moved,
        "movedFrom": (
            {"startsAt": info["fromStartsAt"], "endsAt": info["fromEndsAt"], "place": info["fromPlace"]} if info["fromStartsAt"] is not None else None
        ),
        "sessionLabel": format_date_time(info["startsAt"], info["timezone"], _TIME_LABEL) if len(siblings) > 1 else None,
    }
