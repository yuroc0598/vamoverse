from __future__ import annotations

import base64
import json
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core import json as codec
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.bookings.repo import move_requests as repo
from app.domains.bookings.repo.status import ASKED_STATUSES, OPEN_STATUSES
from app.domains.calendar.service.calendar_text import offering_kind
from app.domains.coaches.service.courts import get_court
from app.domains.schedule.service.offerings import get_offering
from app.domains.schedule.service.sessions import require_own_session, require_session
from app.shared import time as ttime
from app.shared.names import first_name

if TYPE_CHECKING:
    from app.domains.bookings.schemas import FamilyMoveAsk
    from app.domains.bookings.types import CoachMovePreview, MoveDateRow, PreviewClash, PreviewDate, PreviewRefusal
    from app.domains.schedule.schemas import CoachMoveAsk, CoachMoveWish
    from app.domains.schedule.types import SessionView


def ask_set(roster: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [row for row in roster if row["status"] in ASKED_STATUSES]


def _bounds(session: SessionView, wish: CoachMoveWish) -> tuple[datetime, datetime]:
    local = ttime.zoned_parts(session["startsAt"], session["timezone"])
    day = str(local["date"]) if wish.scope == "from_then_on" else (wish.date or str(local["date"]))
    starts = ttime.zoned_to_utc(day, wish.start_time or str(local["time"]), session["timezone"])
    minutes = wish.duration_minutes
    if minutes is None:
        minutes = (clock.ms(session["endsAt"]) - clock.ms(session["startsAt"])) // 60_000
    return starts, starts + timedelta(minutes=minutes)


async def _place(t: Db, provider_id: str, session: SessionView, wish: CoachMoveWish) -> tuple[str | None, str | None, str | None, str | None]:
    offering = await get_offering(t, session["offeringId"])
    old_court = session["courtId"] if session["courtId"] is not None else (offering["courtId"] if offering else None)
    old_place = session["locationName"]
    if wish.place is None or (wish.place.court_id is None and wish.place.text is None):
        return old_court, old_court, old_place, old_place
    if wish.place.text is not None:
        if wish.place.text == old_place:
            return old_court, old_court, old_place, old_place
        return old_court, None, old_place, wish.place.text
    court = await get_court(t, provider_id, wish.place.court_id or "")
    if court is None:
        raise fail.not_found("Court")
    return old_court, court["id"], old_place, court["name"]


async def _refusal(t: Db, session: SessionView, starts: datetime, ends: datetime, ignore: list[str] | None = None) -> PreviewRefusal | None:
    if clock.ms(starts) <= clock.ms(clock.business_now()):
        return {"reason": "time_passed", "title": None, "startsAt": None, "endsAt": None}
    if str(ttime.zoned_parts(ends, session["timezone"])["date"]) != str(ttime.zoned_parts(starts, session["timezone"])["date"]):
        return {"reason": "ends_after_midnight", "title": None, "startsAt": None, "endsAt": None}
    clash = await maybe_one(t, repo.OFFERING_OVERLAP, [session["offeringId"], [session["id"], *(ignore or [])], starts, ends])
    if clash:
        return {"reason": "same_class_overlap", "title": clash["title"], "startsAt": clash["startsAt"], "endsAt": clash["endsAt"]}
    coming = await t.query(repo.SERIES_SESSIONS_FROM, [session["offeringId"], clock.business_now()])
    ids = [row["id"] for row in coming if row["id"] != session["id"]]
    if ids and await maybe_one(t, repo.OPEN_ASKING_TIME, [ids, starts, ends]):
        return {"reason": "same_class_overlap", "title": session["title"], "startsAt": starts, "endsAt": ends}
    return None


def _snapshot(session: SessionView, wish: CoachMoveWish, dates: list[PreviewDate], roster: list[dict[str, Any]], refusal: PreviewRefusal | None) -> dict:
    return {
        "wish": {
            "sessionId": session["id"],
            "scope": wish.scope,
            "date": wish.date,
            "startTime": wish.start_time,
            "duration": wish.duration_minutes,
            "court": wish.place.court_id if wish.place else None,
            "text": wish.place.text if wish.place else None,
        },
        "dates": {
            entry["sessionId"]: {"old": clock.ms(entry["old"]["startsAt"]), "new": [clock.ms(entry["new"]["startsAt"]), clock.ms(entry["new"]["endsAt"])]}
            for entry in dates
        },
        "roster": sorted(row["id"] for row in roster),
        "prices": sorted(f"{row['id']}:{row['priceCents']}:{row['paymentStatus']}" for row in roster),
        "refusal": (refusal or {}).get("reason"),
    }


def _token(snapshot: dict) -> str:
    return base64.urlsafe_b64encode(codec.text(snapshot).encode()).decode()


def open_token(version: str) -> dict | None:
    try:
        return json.loads(base64.urlsafe_b64decode(version.encode()).decode())
    except (ValueError, AttributeError):
        return None


async def _preview_clashes(t: Db, session: SessionView, starts: datetime, ends: datetime) -> list[PreviewClash]:
    from app.domains.bookings.service.move_clashes import coach_clashes

    return await coach_clashes(
        t,
        session["providerId"],
        session["providerUserId"],
        starts,
        ends,
        session["timezone"],
        {"sessions": [session["id"]], "offering": session["offeringId"]},
    )


async def _scope_sessions(db: Db, session: SessionView, scope: str) -> list[SessionView]:
    if scope == "one":
        return [session]
    coming = await db.query(repo.SERIES_SESSIONS_FROM, [session["offeringId"], clock.business_now()])
    out = [session]
    for row in coming:
        if row["id"] == session["id"]:
            continue
        later = await require_session(db, row["id"])
        if later["status"] != "scheduled" or clock.ms(later["startsAt"]) <= clock.ms(session["startsAt"]):
            continue
        out.append(later)
    return out


async def preview_coach_move(db: Db, provider_id: str, wish: CoachMoveWish, ignore: list[str] | None = None) -> CoachMovePreview:
    if wish.day_id is not None:
        raise fail.bad_request("Camp days move with the next update.", {"reason": "camp_days_not_yet"})
    assert wish.session_id is not None
    session = await require_own_session(db, provider_id, wish.session_id)
    if session["status"] != "scheduled" or clock.ms(session["startsAt"]) <= clock.ms(clock.business_now()):
        raise fail.conflict("This session has started, so it can’t be moved.", {"reason": "session_started"})
    sessions = await _scope_sessions(db, session, wish.scope)
    dates: list[PreviewDate] = []
    clashes: list[PreviewClash] = []
    refusal: PreviewRefusal | None = None
    roster: list[dict[str, Any]] = []
    for one in sessions:
        starts, ends = _bounds(one, wish)
        old_court, new_court, old_place, new_place = await _place(db, provider_id, one, wish)
        if clock.ms(starts) == clock.ms(one["startsAt"]) and clock.ms(ends) == clock.ms(one["endsAt"]) and new_court == old_court and new_place == old_place:
            continue
        own = await db.query(repo.SESSION_ROSTER_OPEN, [one["id"], list(OPEN_STATUSES)])
        roster.extend(own)
        if refusal is None:
            refusal = await _refusal(db, one, starts, ends, ignore)
        clashes.extend(await _preview_clashes(db, one, starts, ends))
        dates.append(
            {
                "sessionId": one["id"],
                "title": one["title"],
                "kind": offering_kind(one["kind"]),
                "old": {"startsAt": one["startsAt"], "endsAt": one["endsAt"], "place": old_place},
                "new": {"startsAt": starts, "endsAt": ends, "place": new_place},
                "booked": len(ask_set(own)),
            }
        )
    if not dates:
        raise fail.bad_request("Pick a new day, time or place.", {"reason": "no_change"})
    dates.sort(key=lambda d: (clock.ms(d["old"]["startsAt"]), d.get("sessionId") or d.get("dayId") or ""))
    asked = ask_set(roster)
    families = sorted({row["bookedByUserId"] for row in asked})
    named = asked or [row for row in roster if row["status"] == "invited"]
    users = {row["id"]: row["userId"] for row in await db.query(repo.ASKED_PLAYER_USERS, [[row["playerId"] for row in named]])} if named else {}
    parent_managed = any(users.get(row["playerId"]) != row["bookedByUserId"] for row in asked)
    if any(users.get(row["playerId"]) != row["bookedByUserId"] for row in named):
        answerers = list(dict.fromkeys(row["bookedByUserId"] for row in named))
        answerer_names = {}
        for uid in answerers:
            row = await maybe_one(db, repo.USER_NAME, [uid])
            answerer_names[uid] = (row or {}).get("name") or ""
        names = [first_name(answerer_names[uid]) for uid in answerers]
    else:
        names = [first_name(row["playerName"]) for row in named]
    return {
        "version": _token(_snapshot(session, wish, dates, roster, refusal)),
        "kind": "one_on_one" if session["capacity"] == 1 else "class",
        "onlyInvited": not asked and any(row["status"] == "invited" for row in roster),
        "reasonNeeded": bool(roster),
        "booked": {
            "families": len(families),
            "players": len(asked),
            "names": names,
            "countAs": "families" if parent_managed else "players",
        },
        "dates": dates,
        "clashes": clashes,
        "refusal": refusal,
    }


def _date_rows(preview: CoachMovePreview, change_id: str, courts: dict[str, tuple[str | None, str | None]]) -> list[MoveDateRow]:
    dates: list[MoveDateRow] = []
    for entry in preview["dates"]:
        old, new = entry["old"], entry["new"]
        changes = []
        if clock.ms(new["startsAt"]) != clock.ms(old["startsAt"]) or clock.ms(new["endsAt"]) != clock.ms(old["endsAt"]):
            changes.append("time")
        if new["place"] != old["place"]:
            changes.append("place")
        dates.append(
            {
                "id": new_id("mdt"),
                "changeId": change_id,
                "sessionId": entry.get("sessionId"),
                "dayId": entry.get("dayId"),
                "changes": changes,
                "oldStartsAt": old["startsAt"],
                "oldEndsAt": old["endsAt"],
                "newStartsAt": new["startsAt"],
                "newEndsAt": new["endsAt"],
                "oldCourtId": courts.get(entry.get("sessionId") or "", (None, None))[0],
                "newCourtId": courts.get(entry.get("sessionId") or "", (None, None))[1],
                "oldPlace": old["place"],
                "newPlace": new["place"],
                "state": "open",
            }
        )
    return dates


@dataclass
class StoreOptions:
    body: CoachMoveAsk | FamilyMoveAsk
    courts: dict[str, tuple[str | None, str | None]]
    wish: CoachMoveWish
    asked_by: str = "coach"
    ignore: list[str] | None = None
