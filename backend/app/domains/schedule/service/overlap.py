from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db
from app.core.errors import fail
from app.core.text import fill
from app.domains.bookings.service.cancelling import cancel_session
from app.domains.calendar.service.calendar_text import time_range_text
from app.domains.schedule.repo import overlap as repo
from app.shared import format as fmt
from app.shared import time as ttime
from app.shared.holidays import holiday_on
from app.shared.wording import OVERLAP_COPY

if TYPE_CHECKING:
    from app.domains.schedule.types import OverlapChoice

_WITH = "with"

PLURAL_DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]


def _day_text(starts_at: datetime, tz: str) -> str:
    return ttime.format_date_time(starts_at, tz, {"hour": None, "minute": None})


def _when_text(c: dict[str, Any]) -> str:
    return f"{time_range_text(c['startsAt'], c['endsAt'], c['timezone'])} on {_day_text(c['startsAt'], c['timezone'])}"


def _clash_of(c: dict[str, Any]) -> dict[str, Any]:
    return {"title": c["title"], "startsAt": c["startsAt"], "endsAt": c["endsAt"], "timezone": c["timezone"]}


def _empty_clash_text(clashes: list[dict[str, Any]]) -> str:
    first = clashes[0]
    tz = first["timezone"]
    if len(clashes) == 1:
        return f"You already have an open {first['title']} at {time_range_text(first['startsAt'], first['endsAt'], tz)} on {_day_text(first['startsAt'], tz)}."
    from_ = ttime.format_date_time(first["startsAt"], tz, {"weekday": None, "hour": None, "minute": None})
    range_ = time_range_text(first["startsAt"], first["endsAt"], tz)
    weekday = int(str(ttime.zoned_parts(first["startsAt"], tz)["weekday"]))
    same = all(
        time_range_text(c["startsAt"], c["endsAt"], tz) == range_ and int(str(ttime.zoned_parts(c["startsAt"], tz)["weekday"])) == weekday for c in clashes
    )
    if same:
        return f"You already have {len(clashes)} open times at {range_} on {PLURAL_DAYS[weekday]} (from {from_})."
    return f"You already have {len(clashes)} open times at those hours (from {from_})."


async def _event_days(t: Db, provider_id: str, session_ids: list[str], choice: OverlapChoice) -> list[str]:
    rows = await t.query(repo.EVENT_DAYS_SQL, [provider_id, session_ids])
    if not rows:
        return []
    ids = list(dict.fromkeys(r["sessionId"] for r in rows))
    can_skip = not any(r["booked"] for r in rows)
    if choice.get("skipEventDays") and can_skip:
        for id in ids:
            r = next(x for x in rows if x["sessionId"] == id)
            await t.query(repo.SKIP_EVENT_SQL, [id, r["timezone"], r["title"]])
        await t.query(repo.DELETE_UNBOOKED_SQL, [ids])
        return ids
    tz = rows[0]["timezone"]
    events = fmt.name_list(list(dict.fromkeys(r["title"] for r in rows)))
    first = rows[0]
    if len(ids) == 1:
        message = fill(
            OVERLAP_COPY["eventOne"],
            event=events,
            date=_day_text(first["dayStarts"], tz),
            range=time_range_text(first["dayStarts"], first["dayEnds"], tz),
        )
        skip = fill(OVERLAP_COPY["skipOne"], date=ttime.format_date_time(first["startsAt"], tz, {"weekday": None, "hour": None, "minute": None}))
    else:
        first_seen: dict[str, dict[str, Any]] = {}
        for r in rows:
            first_seen.setdefault(r["sessionId"], r)
        message = fill(
            OVERLAP_COPY["eventMany"],
            event=events,
            dates=fmt.name_list([ttime.format_date_time(first_seen[id]["startsAt"], tz, {"weekday": None, "hour": None, "minute": None}) for id in ids]),
        )
        skip = fill(OVERLAP_COPY["skipMany"], n=len(ids))
    raise fail.conflict(
        message,
        {
            "reason": "overlap_event",
            "sessionIds": ids,
            "choices": {"skip": skip, "cancel": OVERLAP_COPY["pickAnotherButton"]} if can_skip else {"cancel": OVERLAP_COPY["pickAnotherButton"]},
        },
    )


async def check_overlaps(t: Db, provider_id: str, session_ids: list[str], choice: OverlapChoice, moved: Sequence[str] = ()) -> list[str]:
    if not session_ids and not moved:
        return []
    await t.query(repo.ADVISORY_LOCK, [provider_id])
    skipped = await _event_days(t, provider_id, session_ids, choice) if choice.get("events") else []
    dates = [*moved, *(id for id in session_ids if id not in skipped)]
    if not dates:
        return skipped
    locked = await t.query(repo.LOCKED_SQL, [provider_id, dates, choice.get("ignoreKeptOf")])
    ids = list(dict.fromkeys(r["id"] for r in locked))
    if not ids:
        return skipped
    clashes = await t.query(repo.CLASHES_SQL, [ids, clock.business_now()])
    booked = next((c for c in clashes if c["names"]), next((c for c in clashes if c["people"]), None))
    if booked is not None and (choice.get("removeEmpty") or not choice.get("allowOverlap")):
        with_names = f" {_WITH} {booked['names']}" if booked["names"] else ""
        raise fail.conflict(
            f"You already have {booked['title']}{with_names} at {_when_text(booked)}. {OVERLAP_COPY['pickAnother']}",
            {"reason": "overlap_booked", "sessionId": booked["id"], "clash": _clash_of(booked)},
        )
    removable = [c for c in clashes if not c["started"]]
    if not choice.get("allowOverlap"):
        choices: dict[str, Any] = {
            "remove": OVERLAP_COPY["removeThem"] if len(removable) > 1 else OVERLAP_COPY["removeIt"],
            "keep": OVERLAP_COPY["keepBoth"],
            "cancel": OVERLAP_COPY["cancel"],
        }
        raise fail.conflict(
            _empty_clash_text(clashes),
            {
                "reason": "overlap_empty",
                "emptySessionIds": [c["id"] for c in removable],
                "clash": _clash_of(clashes[0]) if clashes else None,
                "choices": choices if removable else {"keep": choices["keep"], "cancel": choices["cancel"]},
            },
        )
    if choice.get("removeEmpty"):
        for c in removable:
            await cancel_session(t, provider_id, c["id"], None)
    return skipped


async def check_holidays(t: Db, session_ids: list[str], choice: OverlapChoice) -> list[str]:
    if not session_ids or choice.get("holidays") == "keep":
        return []
    rows = await t.query(repo.HOLIDAY_ROWS_SQL, [session_ids])
    hits = []
    for r in rows:
        date = str(ttime.zoned_parts(r["startsAt"], r["timezone"])["date"])
        name = holiday_on(date)
        if name and not r["booked"]:
            hits.append({**r, "date": date, "name": name})
    if not hits:
        return []
    if choice.get("holidays") == "skip":
        for h in hits:
            await t.query(repo.SKIP_HOLIDAY_SQL, [h["offeringId"], h["date"], h["name"]])
        await t.query(repo.DELETE_UNBOOKED_SQL, [[h["id"] for h in hits]])
        return [h["id"] for h in hits]
    days = list({h["date"]: h for h in hits}.values())
    lst = fmt.name_list([f"{_day_text(h['startsAt'], h['timezone'])} ({h['name']})" for h in days])
    raise fail.conflict(
        fill(OVERLAP_COPY["holidays"], list=lst, them="it" if len(days) == 1 else "them"),
        {
            "reason": "holidays",
            "dates": [h["date"] for h in days],
            "choices": {
                "skip": OVERLAP_COPY["skipHolidayOne"] if len(days) == 1 else OVERLAP_COPY["skipHolidays"],
                "keep": OVERLAP_COPY["keepHolidayOne"] if len(days) == 1 else OVERLAP_COPY["keepHolidays"],
            },
        },
    )
