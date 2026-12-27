from app.core.db import Db
from app.core.errors import fail
from app.core.text import fill
from app.domains.accounts.types import Actor
from app.domains.bookings.service.everyone_came import everyone_came_to_day, everyone_came_to_session
from app.domains.calendar.repo import attendance as attendance_repo
from app.domains.calendar.types import EveryoneCameAnswer
from app.domains.events.types import EventRow
from app.domains.settlement.service.settlement import run_effects
from app.shared.wording import ATTENDANCE_COPY


async def mark_everyone_came(
    db: Db,
    me: Actor,
    session_id: str | None,
    event: EventRow | None,
    day_id: str | None,
    absent_player_ids: list[str] | None = None,
    version: str | None = None,
    past_page: bool = False,
) -> EveryoneCameAnswer:
    if session_id:
        if not me["providerId"]:
            raise fail.not_found("Session")
        done = await everyone_came_to_session(me["providerId"], session_id, absent_player_ids, version)
        await run_effects(db, done["effects"])
        marked = done["marked"]
        saved = done["saved"]
        state_version = done["version"]
        players = done["players"]
    else:
        assert event is not None and day_id is not None
        done = await everyone_came_to_day(event, day_id, me["userId"], absent_player_ids, version)
        marked = done["marked"]
        saved = done["saved"]
        state_version = done["version"]
        players = done["players"]
    if marked:
        already = 0
    elif session_id:
        already = len(await db.query(attendance_repo.ATTENDANCE_SESSION, [session_id]))
    else:
        already = len(await db.query(attendance_repo.ATTENDANCE_DAY, [day_id]))
    if saved:
        came = sum(1 for p in players if p["came"])
        total = len(players)
        every, some = ("savedPastAll", "savedPast") if past_page else ("savedAll", "saved")
        key = every if came == total else some
        message: str = fill(ATTENDANCE_COPY[key], came=came, total=total)
    else:
        message = ATTENDANCE_COPY["already"] if already else ATTENDANCE_COPY["nobody"]
    return {"marked": marked, "message": message, "version": state_version, "players": players}
