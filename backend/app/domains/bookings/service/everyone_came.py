from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from app.core import clock
from app.core.db import tx
from app.core.errors import AppError, fail
from app.domains.bookings.repo import everyone_came as repo
from app.domains.bookings.service.attendance import mark_attendance
from app.domains.bookings.service.attendance_preview import day_attendance_facts, session_attendance_facts
from app.domains.bookings.service.records import add_effects, as_dt, lock_session, no_effects
from app.domains.events.repo.signups import MARK_ATTENDANCE_SQL
from app.shared.wording import ATTENDANCE_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import EveryoneCame
    from app.domains.events.types import EventRow

STALE_ATTENDANCE = "The attendance changed in the meantime. Please check again."


def _want(player_id: str | None, absent: set[str]) -> Literal["attended", "no_show"]:
    return "no_show" if player_id is not None and player_id in absent else "attended"


async def everyone_came_to_session(provider_id: str, session_id: str, absent_player_ids: list[str] | None = None, version: str | None = None) -> EveryoneCame:
    async with tx() as t:
        session = await lock_session(t, session_id)
        if session["providerId"] != provider_id:
            raise fail.not_found("Session")
        if clock.ms(as_dt(session["startsAt"])) > clock.ms(clock.business_now()):
            raise fail.conflict(ATTENDANCE_COPY["notStarted"], {"reason": "not_started"})
        facts = await session_attendance_facts(t, provider_id, session_id)
        if version is not None and version != facts["version"]:
            raise fail.conflict(STALE_ATTENDANCE, {"reason": "stale_version", "version": facts["version"], "players": facts["players"]})
        absent = set(absent_player_ids or [])
        effects = no_effects()
        marked = 0
        saved = 0
        players = []
        try:
            for p in facts["players"]:
                have: Literal["confirmed", "attended", "no_show"] = "attended" if p["came"] is True else ("no_show" if p["came"] is False else "confirmed")
                want = _want(p["playerId"], absent)
                if have != "confirmed" and have == want:
                    players.append({"playerId": p["playerId"], "came": want == "attended"})
                    continue
                add_effects(effects, (await mark_attendance(t, provider_id, p["bookingId"], want))["effects"])
                saved += 1
                if want == "attended":
                    marked += 1
                players.append({"playerId": p["playerId"], "came": want == "attended"})
        except AppError as error:
            if error.code == "conflict" and (error.details or {}).get("reason") == "money_returned":
                raise fail.conflict(error.message, {**(error.details or {}), "version": facts["version"], "players": facts["players"]}) from error
            raise
        return {"marked": marked, "saved": saved, "version": facts["version"], "players": players, "effects": effects}


async def everyone_came_to_day(
    event: EventRow, day_id: str, user_id: str, absent_player_ids: list[str] | None = None, version: str | None = None
) -> EveryoneCame:
    async with tx() as t:
        days = await t.query(repo.EVENT_DAY, [day_id, event["id"]])
        day = days[0] if days else None
        if day is None:
            raise fail.not_found("Day")
        if clock.ms(as_dt(day["startsAt"])) > clock.ms(clock.business_now()):
            raise fail.conflict(ATTENDANCE_COPY["notStarted"], {"reason": "not_started"})
        facts = await day_attendance_facts(t, event["id"], day_id)
        if version is not None and version != facts["version"]:
            raise fail.conflict(STALE_ATTENDANCE, {"reason": "stale_version", "version": facts["version"], "players": facts["players"]})
        absent = set(absent_player_ids or [])
        marked = 0
        saved = 0
        players = []
        for p in facts["players"]:
            want = "absent" if p["playerId"] is not None and p["playerId"] in absent else "present"
            have = "present" if p["came"] is True else ("absent" if p["came"] is False else None)
            if have == want:
                players.append({"playerId": p["playerId"], "came": want == "present"})
                continue
            await t.query(MARK_ATTENDANCE_SQL, [p["bookingId"], day_id, want, user_id])
            saved += 1
            if want == "present":
                marked += 1
            players.append({"playerId": p["playerId"], "came": want == "present"})
        return {"marked": marked, "saved": saved, "version": facts["version"], "players": players, "effects": no_effects()}
