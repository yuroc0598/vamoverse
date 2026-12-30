from __future__ import annotations

import re
from collections.abc import Awaitable, Callable, Mapping
from datetime import datetime
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.ids import new_id
from app.core.isolate import for_each_isolated
from app.core.text import fill
from app.domains.bookings.repo.status import OPEN_SQL
from app.domains.chat.service import class_mode as chat_mode
from app.domains.coaches.service.courts import get_court
from app.domains.coaches.service.profile import require_provider
from app.domains.payments.service.payhow import check_methods
from app.domains.progress.service.progress import focus_view, offering_focus
from app.domains.schedule.repo import offerings as repo
from app.domains.schedule.service.recurrence import GENERATION_HORIZON_DAYS, expand
from app.domains.schedule.service.series_status import empty_invite_dates, invite_text, series_statuses, session_who
from app.domains.schedule.service.sessions import list_offering_sessions
from app.domains.schedule.service.start_times import last_slot_start
from app.domains.schedule.types import OfferingFields
from app.shared import time as ttime
from app.shared.age_range import audience_for_age_range
from app.shared.wording import ERROR_REASONS, OFFERING_NOUNS, SERIES_GAP_COPY, SERIES_STATUS_COPY

OFFERING_DEFAULTS = {
    "description": None,
    "discipline": None,
    "audience": "adults",
    "ageMin": None,
    "ageMax": None,
    "methods": [],
    "cardTiming": None,
    "acceptsCredits": False,
    "levelSystem": None,
    "levelMin": None,
    "levelMax": None,
    "levelTiers": None,
    "visibility": "public",
    "courtId": None,
    "locationName": None,
    "locationNote": None,
    "slotsPerDay": 1,
    "repeatWeekdays": None,
    "repeatEveryWeeks": 1,
    "endDate": None,
}

if TYPE_CHECKING:
    from app.domains.coaches.types import ProviderSettings
    from app.domains.schedule.types import (
        CoachOffering,
        CreatedResult,
        EventOverlap,
        ExtendCandidate,
        GapRow,
        Offering,
        RecurrenceSpec,
        SeriesGap,
        SeriesListItem,
        StudentRef,
    )

LEVEL_RANGES: dict[str, list[float]] = {"utr": [1, 16.5], "ntrp": [1, 7], "wtn": [1, 40]}

SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]


def series_label(o: Mapping[str, Any], names: str | None) -> str:
    start = str(o["startTime"])
    h, m = (int(x) for x in start.split(":")[:2])
    time = f"{h % 12 or 12}{f':{m:02d}' if m else ''} {'AM' if h < 12 else 'PM'}"
    if o["repeatWeekdays"]:
        when = ", ".join(SHORT_DAYS[d] for d in o["repeatWeekdays"])
    else:
        when = ttime.format_date_time(
            ttime.zoned_to_utc(o["startDate"], o["startTime"][:5], o["timezone"]), o["timezone"], {"weekday": None, "hour": None, "minute": None}
        )
    people = None
    if names:
        parts = re.split(", ", names)
        people = ", ".join(parts[:2]) + (f" +{len(parts) - 2}" if len(parts) > 2 else "")
    return " · ".join([x for x in [o["title"], f"{when} {time}", people] if x])


def fill_count(text: str, n: int) -> str:
    return fill(text, n=n, dates="date" if n == 1 else "dates")


async def list_weekly_series(db: Db, provider_id: str) -> list[SeriesListItem]:
    offerings = await list_offerings(db, provider_id)
    names = await db.query(repo.OFFERING_NAMES_SQL, [provider_id, clock.business_now()])
    by_offering = {n["offeringId"]: n["names"] for n in names}
    return [{**o, "label": series_label(o, by_offering.get(o["id"]))} for o in offerings if o["repeatWeekdays"]]


async def get_coach_offering(db: Db, provider_id: str, offering_id: str) -> CoachOffering:
    offering = await require_own_offering(db, provider_id, offering_id)
    upcoming = await list_offering_sessions(db, offering_id)
    noun = OFFERING_NOUNS[offering["kind"]]
    gaps = await series_gaps(db, offering, upcoming[-1]["startsAt"] if upcoming else None)
    empty = await empty_invite_dates(db, offering_id)
    cancelled_by = len(await session_who(db, empty)) if empty else 0
    return {
        **offering,
        "upcoming": upcoming,
        "gaps": gaps,
        "emptyDates": {
            "count": len(empty),
            "label": SERIES_STATUS_COPY["removeEmptyOne"] if len(empty) == 1 else fill_count(SERIES_STATUS_COPY["removeEmpty"], len(empty)),
            "confirm": SERIES_STATUS_COPY["removeEmptyOneConfirm"] if len(empty) == 1 else fill_count(SERIES_STATUS_COPY["removeEmptyConfirm"], len(empty)),
        }
        if cancelled_by
        else None,
        "upcomingTitle": fill(
            SERIES_STATUS_COPY["upcoming"],
            total=len(upcoming),
            lessons=noun if len(upcoming) == 1 else f"{noun}s",
        ),
        "statusText": (await series_statuses(db, [offering_id])).get(offering_id),
        "inviteText": await invite_text(db, offering_id=offering_id),
        "usualFocus": None if offering["kind"] == "hitting" else {**focus_view(await offering_focus(db, offering_id)), "canEdit": True},
    }


async def validate(db: Db, provider: ProviderSettings, o: OfferingFields) -> None:
    if o["kind"] == "hitting":
        if not provider["offersHitting"] and not provider["offersCoaching"]:
            raise fail.forbidden("Turn on paid hitting in your settings first.")
    elif not provider["offersCoaching"]:
        raise fail.forbidden("Turn on coaching in your settings first.")
    if o["priceCents"] > 0 and o["priceCents"] < 100:
        raise fail.bad_request("Set a price of at least $1, or make it free.")
    if o["acceptsCredits"] and o["priceCents"] == 0:
        raise fail.bad_request("Free lessons don’t use packages.")
    if o["kind"] == "private" and o["capacity"] != 1:
        raise fail.bad_request("Private lessons are for one player.")
    if o["kind"] == "semi_private" and (o["capacity"] < 2 or o["capacity"] > 4):
        raise fail.bad_request("A lesson of this size takes 2–4 players.")
    if o["slotsPerDay"] > 1 and o["capacity"] != 1:
        raise fail.bad_request("Open slots are one player each.")
    if o["discipline"] in ("mens_doubles", "womens_doubles", "mixed_doubles") and o["kind"] not in ("group", "semi_private"):
        raise fail.bad_request("Men’s, women’s, and mixed formats are for groups.")
    if o["levelSystem"]:
        lo, hi = LEVEL_RANGES[o["levelSystem"]]
        for v in (o["levelMin"], o["levelMax"]):
            if v is not None and (v < lo or v > hi):
                raise fail.bad_request(f"{o['levelSystem'].upper()} levels run {lo}–{hi}.")
        if o["levelMin"] is not None and o["levelMax"] is not None and o["levelMin"] > o["levelMax"]:
            raise fail.bad_request("Minimum level is above the maximum.")
    elif o["levelMin"] is not None or o["levelMax"] is not None:
        raise fail.bad_request("Choose a rating system for the level range.")
    if o["ageMin"] is not None and o["ageMax"] is not None and o["ageMin"] > o["ageMax"]:
        raise fail.bad_request("Minimum age is above the maximum.")
    if o["audience"] != "adults" and provider["safetyStatus"] != "verified":
        raise fail.forbidden("Sessions for juniors need a completed safety check (Settings → Coaching & paid hitting).")
    if o["courtId"] is not None and not await get_court(db, provider["id"], o["courtId"]):
        raise fail.not_found("Court")
    if o["endDate"] and o["endDate"] < o["startDate"]:
        raise fail.bad_request("End date is before the start date.")


def to_spec(o: Mapping[str, Any]) -> RecurrenceSpec:
    return {
        "timezone": o["timezone"],
        "startDate": o["startDate"],
        "startTime": o["startTime"],
        "durationMinutes": o["durationMinutes"],
        "slotsPerDay": o["slotsPerDay"],
        "repeatWeekdays": o["repeatWeekdays"],
        "repeatEveryWeeks": o["repeatEveryWeeks"],
        "endDate": o["endDate"],
    }


async def students_of(t: Db, offering_id: str) -> list[StudentRef]:
    return await t.query(repo.students_sql(OPEN_SQL), [offering_id, clock.business_now()])


async def days_taken_out(db: Db, offering: Mapping[str, Any]) -> set[str]:
    tz = str(offering["timezone"])
    cancelled = await db.query(repo.CANCELLED_DAYS_SQL, [offering["id"], clock.business_now(), offering["slotsPerDay"] == 1])
    skipped = [s["date"] for s in await db.query(repo.SKIPS_SQL, [offering["id"]]) if offering["slotsPerDay"] == 1 or s["reason"] == "holiday"]
    return {*(_day_of(c["startsAt"], tz) for c in cancelled), *skipped, *await _days_removed(db, offering)}


async def _days_removed(db: Db, offering: Mapping[str, Any]) -> set[str]:
    if offering["slotsPerDay"] != 1 or not offering["repeatWeekdays"]:
        return set()
    removed = await db.query(repo.REMOVED_DAYS_SQL, [offering["id"], clock.business_now()])
    days = {_day_of(r["startsAt"], str(offering["timezone"])) for r in removed}
    return {day for day in days if expand(to_spec(offering), day, day)}


async def generate_sessions(db: Db, offering: Offering, from_: str, through: str, skip_days: set[str] | None = None) -> int:
    now = clock.ms(clock.business_now())
    skip = skip_days if skip_days is not None else await days_taken_out(db, offering)
    kept_days = {
        str(ttime.zoned_parts(k["startsAt"], offering["timezone"])["date"]) for k in await db.query(repo.KEPT_DAYS_SQL, [offering["id"], clock.business_now()])
    }
    occurrences = [
        o
        for o in expand(to_spec(offering), from_, through)
        if clock.ms(o["startsAt"]) > now
        and str(ttime.zoned_parts(o["startsAt"], offering["timezone"])["date"]) not in kept_days
        and str(ttime.zoned_parts(o["startsAt"], offering["timezone"])["date"]) not in skip
    ]
    for o in occurrences:
        await db.query(
            repo.INSERT_SESSION_SQL,
            [new_id("ses"), offering["id"], offering["providerId"], o["startsAt"], o["endsAt"], offering["capacity"], offering["priceCents"]],
        )
    await db.query(repo.TOUCH_GENERATED_SQL, [offering["id"], through])
    return len(occurrences)


def _fmt_day(at: datetime, time_zone: str) -> str:
    return ttime.format_date_time(at, time_zone, {"hour": None, "minute": None})


def _day_of(at: datetime, time_zone: str) -> str:
    return str(ttime.zoned_parts(at, time_zone)["date"])


def _cancelled_text(r: GapRow, tz: str) -> str:
    base = fill(SERIES_GAP_COPY["cancelled"], date=_fmt_day(r["startsAt"], tz))
    return base + f" · {r['reason']}" if r["reason"] else base


async def series_gaps(db: Db, offering: Offering, through: datetime | None) -> list[SeriesGap]:
    if not offering["repeatWeekdays"] or not through:
        return []
    tz = offering["timezone"]
    rows = await db.query(repo.GAPS_SESSIONS_SQL, [offering["id"], through, clock.business_now()])
    live = {_day_of(r["startsAt"], tz) for r in rows if r["status"] == "scheduled"}
    cancelled = [r for r in rows if r["status"] == "cancelled" and not r["seriesCancel"] and _day_of(r["startsAt"], tz) not in live]
    removed = [r for r in rows if r["status"] == "cancelled" and r["seriesCancel"] and _day_of(r["startsAt"], tz) not in live]
    any_row = {_day_of(r["startsAt"], tz) for r in rows}
    why = {r["date"]: r for r in await db.query(repo.SKIPS_SQL, [offering["id"]])}
    add = SERIES_GAP_COPY["addBack"] if offering["status"] == "active" else None
    today = ttime.today_in(tz, clock.business_now())
    last = _day_of(through, tz)
    skipped = [
        o
        for o in expand(to_spec(offering), today, last)
        if clock.ms(o["startsAt"]) > clock.ms(clock.business_now()) and _day_of(o["startsAt"], tz) not in any_row
    ]

    def _skipped_text(at: datetime) -> str:
        r = why.get(_day_of(at, tz))
        if r and r["reason"] == "holiday":
            return fill(SERIES_GAP_COPY["skippedHoliday"], date=_fmt_day(at, tz))
        if r and r["reason"] == "event" and r["detail"]:
            return fill(SERIES_GAP_COPY["skippedEvent"], date=_fmt_day(at, tz), event=r["detail"])
        return fill(SERIES_GAP_COPY["skipped"], date=_fmt_day(at, tz))

    out: list[SeriesGap] = [
        *[{"startsAt": r["startsAt"], "text": _cancelled_text(r, tz), "date": _day_of(r["startsAt"], tz), "addBackLabel": add} for r in cancelled],
        *[
            {
                "startsAt": r["startsAt"],
                "text": fill(SERIES_GAP_COPY["removed"], date=_fmt_day(r["startsAt"], tz)),
                "date": _day_of(r["startsAt"], tz),
                "addBackLabel": add,
            }
            for r in removed
        ],
        *[{"startsAt": o["startsAt"], "text": _skipped_text(o["startsAt"]), "date": _day_of(o["startsAt"], tz), "addBackLabel": add} for o in skipped],
        *[
            {
                "startsAt": ttime.zoned_to_utc(d, offering["startTime"][:5], offering["timezone"]),
                "text": _skipped_text(ttime.zoned_to_utc(d, offering["startTime"][:5], offering["timezone"])),
                "date": d,
                "addBackLabel": add,
            }
            for d in [d for d in why if d > last and d >= today and d not in live]
        ],
    ]
    out.sort(key=lambda g: clock.ms(g["startsAt"]))
    return out


async def get_offering(db: Db, offering_id: str) -> Offering | None:
    return await maybe_one(db, repo.GET_OFFERING_SQL, [offering_id])


async def require_own_offering(db: Db, provider_id: str, offering_id: str) -> Offering:
    offering = await get_offering(db, offering_id)
    if not offering or offering["providerId"] != provider_id:
        raise fail.not_found("Session series")
    return offering


async def list_offerings(db: Db, provider_id: str) -> list[Offering]:
    return await db.query(repo.LIST_OFFERINGS_SQL, [provider_id])


async def event_overlaps(db: Db, provider_id: str, offering_id: str) -> list[EventOverlap]:
    return await db.query(repo.EVENT_OVERLAPS_SQL, [provider_id, offering_id, clock.business_now()])


async def create_offering[T](
    db: Db,
    provider_id: str,
    wish: Mapping[str, Any],
    in_same_tx: Callable[[Db, Offering], Awaitable[T]],
    before_insert: Callable[[Db], Awaitable[None]] | None = None,
) -> CreatedResult[T]:
    provider = await require_provider(db, provider_id)
    given: dict[str, Any] = {**OFFERING_DEFAULTS, **wish}
    checked = await check_methods(db, provider_id, given["priceCents"], given["methods"], given["cardTiming"])
    given = {**given, **checked}
    given["audience"] = audience_for_age_range(given.get("ageMin"), given.get("ageMax"), given["audience"])
    await validate(db, provider, OfferingFields(**{field: given[field] for field in OfferingFields.__annotations__}))
    if not given["repeatWeekdays"] and last_slot_start(given, provider["timezone"]) <= clock.ms(clock.business_now()):
        raise fail.bad_request(ERROR_REASONS["start_passed"], {"reason": "start_passed"})
    id = new_id("off")

    async def _run(t: Db) -> CreatedResult[T]:
        if before_insert:
            await before_insert(t)
        await t.query(
            repo.INSERT_OFFERING_SQL,
            [
                id,
                provider_id,
                given["kind"],
                given["title"],
                given["description"],
                given["discipline"],
                given["audience"],
                given["capacity"],
                given["priceCents"],
                given["methods"],
                given["acceptsCredits"],
                given["levelSystem"],
                given["levelMin"],
                given["levelMax"],
                given["visibility"],
                given["courtId"],
                given["locationName"],
                given["locationNote"],
                provider["timezone"],
                given["startDate"],
                given["startTime"],
                given["durationMinutes"],
                given["slotsPerDay"],
                given["repeatWeekdays"],
                given["repeatEveryWeeks"],
                given["endDate"],
                given["levelTiers"],
                given["cardTiming"],
                given.get("ageMin"),
                given.get("ageMax"),
            ],
        )
        offering = await get_offering(t, id)
        assert offering is not None
        today = ttime.today_in(provider["timezone"], clock.business_now())
        sessions_created = await generate_sessions(t, offering, today, ttime.add_days(today, GENERATION_HORIZON_DAYS))
        if sessions_created == 0:
            raise fail.bad_request("That schedule has no upcoming dates. Check the start date, days, and end date.")
        await chat_mode.handle_offering_published(
            t,
            {
                "kind": "offering.published",
                "offeringId": id,
                "chatMode": given.get("chat", "one"),
                "archiveAfterWeeks": given.get("archiveAfterWeeks", 2),
            },
        )
        extra = await in_same_tx(t, offering)
        return {"offering": offering, "sessionsCreated": sessions_created, "eventOverlaps": await event_overlaps(t, provider_id, id), "extra": extra}

    async with tx() as t:
        return await _run(t)


async def extend_all_sessions(db: Db) -> int:
    offerings = await db.query(repo.EXTEND_CANDIDATES_SQL, [])
    created = 0

    async def _one(offering: ExtendCandidate) -> None:
        nonlocal created
        today = ttime.today_in(offering["timezone"], clock.business_now())
        through = ttime.add_days(today, GENERATION_HORIZON_DAYS)
        if offering["generatedThrough"] and offering["generatedThrough"] >= through:
            return
        async with tx() as t:
            created += await generate_sessions(t, offering, ttime.add_days(offering["generatedThrough"], 1) if offering["generatedThrough"] else today, through)

    await for_each_isolated(offerings, "offerings.extend_failed", lambda o: o["id"], _one)
    return created
