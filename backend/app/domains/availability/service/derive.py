from datetime import date, datetime
from typing import Literal

from app.core import clock
from app.core.db import Db, tx
from app.core.errors import fail
from app.domains.availability.repo import derive as repo
from app.domains.availability.service.wall import ambiguous_offset, day_bounds, wall_to_instant
from app.domains.availability.types import (
    ActiveRule,
    AvailabilityDay,
    AvailabilityRead,
    BusySpan,
    Capability,
    CourtResolution,
    Courts,
    DayBase,
    DayBuild,
    DayRange,
    Fragment,
    HourRow,
    Interval,
    OccupiedSpan,
    Occurrence,
    OnceRow,
    PersonalSpan,
    ProviderRow,
    RoleResolution,
    TimeOffSpan,
)
from app.domains.coaches.service.courts import list_courts
from app.domains.coaches.service.hours import blocks_between
from app.domains.coaches.service.profile import provider_time_zone
from app.domains.coaches.types import Court
from app.domains.schedule.service.start_times import busy_between
from app.shared.time import add_days, today_in, weekday_of, zoned_parts
from app.shared.wording import HOURS_COPY


def days_input(from_: str, to: str, role: Literal["private", "hitting"] | None) -> DayRange:
    return {"from_": from_, "to": to, "role": role}


MAX_DAYS = 42
MINUTE = 60_000


def resolve_role(provider: ProviderRow, asked: Literal["private", "hitting"] | None = None) -> RoleResolution:
    if asked == "private" and not provider["offersCoaching"]:
        raise fail.bad_request("You don’t offer that.", {"reason": "role_not_offered", "field": "role"})
    if asked == "hitting" and not provider["offersHitting"]:
        raise fail.bad_request("You don’t offer that.", {"reason": "role_not_offered", "field": "role"})
    if asked is not None:
        role: Literal["private", "hitting"] | None = asked
    elif provider["offersCoaching"] and provider["offersHitting"]:
        role = None
    elif provider["offersCoaching"]:
        role = "private"
    elif provider["offersHitting"]:
        role = "hitting"
    else:
        role = None
    if role is None:
        return {"role": None, "unknown": "role_required"}
    minutes = provider["privateMinutes"] if role == "private" else provider["hittingMinutes"]
    return {"role": role, "unknown": None if minutes is not None else "length_missing"}


def _subtract(spans: list[Interval], cut: Interval) -> list[Interval]:
    out: list[Interval] = []
    for s in spans:
        if cut["start"] >= s["end"] or cut["end"] <= s["start"]:
            out.append(s)
        else:
            if min(cut["start"], s["end"]) > s["start"]:
                out.append({"start": s["start"], "end": min(cut["start"], s["end"])})
            if s["end"] > max(cut["end"], s["start"]):
                out.append({"start": max(cut["end"], s["start"]), "end": s["end"]})
    return out


def _reduce(cuts: list[Interval], start: float, end: float) -> list[Interval]:
    acc: list[Interval] = [{"start": start, "end": end}]
    for cut in cuts:
        acc = _subtract(acc, cut)
    return acc


def _court_for(row: ActiveRule, courts: list[Court]) -> CourtResolution:
    if row["courtId"] or row["courtExplicit"]:
        found = next((c for c in courts if row["courtId"] is not None and c["id"] == row["courtId"]), None)
        if found is not None:
            return {"intent": "explicit", "state": "resolved", "id": found["id"], "name": found["name"]}
        return {"intent": "explicit", "state": "unavailable", "id": None, "name": None}
    first = courts[0] if courts else None
    if first is not None:
        return {"intent": "default", "state": "resolved", "id": first["id"], "name": first["name"]}
    return {"intent": "default", "state": "none_listed", "id": None, "name": None}


async def personal_spans(db: Db, user_id: str, from_: datetime, to: datetime) -> list[PersonalSpan]:
    lessons = await repo.personal_lessons(db, user_id, from_, to)
    days = await repo.personal_event_days(db, user_id, from_, to)
    return [{"startsAt": row["startsAt"], "endsAt": row["endsAt"]} for row in [*lessons, *days]]


def active_on(rules: list[HourRow], once_rows: list[OnceRow], skips: set[str], day: str) -> list[ActiveRule]:
    rows: list[ActiveRule] = [
        *[
            {
                "ruleRef": f"r:{r['id']}" if r["id"] else f"legacy:{r['weekday']}:{r['startTime']}",
                "recurrence": "weekly",
                "startTime": r["startTime"],
                "endTime": r["endTime"],
                "courtId": r["courtId"],
                "courtExplicit": r["courtExplicit"],
            }
            for r in rules
            if r["weekday"] == weekday_of(day) and (not r["startsOn"] or day >= r["startsOn"]) and f"{r['weekday']}:{r['startTime']}:{day}" not in skips
        ],
        *[
            {
                "ruleRef": f"o:{o['id']}",
                "recurrence": "once",
                "startTime": o["startTime"],
                "endTime": o["endTime"],
                "courtId": o["courtId"],
                "courtExplicit": o["courtExplicit"],
            }
            for o in once_rows
            if o["onDate"] == day
        ],
    ]
    rows.sort(key=lambda r: r["startTime"])
    return rows


def overlaps_on(rows: list[ActiveRule]) -> bool:
    return any(i > 0 and r["startTime"] < rows[i - 1]["endTime"] for i, r in enumerate(rows))


async def load_booked(db: Db, provider_id: str, user_id: str, search_from: datetime, search_to: datetime, project_empty_virtual: bool | None) -> list[Interval]:
    out: list[Interval] = []
    for b in [
        *(await busy_between(db, provider_id, search_from, search_to, skip_empty_virtual=project_empty_virtual)),
        *(await personal_spans(db, user_id, search_from, search_to)),
    ]:
        out.append({"start": clock.ms(b["startsAt"]), "end": clock.ms(b["endsAt"])})
    return sorted(out, key=lambda span: (span["start"], span["end"]))


async def load_time_off(db: Db, provider_id: str, search_from: datetime, search_to: datetime, zone: str, gap: int) -> tuple[list[TimeOffSpan], list[Interval]]:
    weekly_wall = {}
    for r in await repo.list_weekly_time_off(db, provider_id):
        a = zoned_parts(r["startsAt"], zone)
        z = zoned_parts(r["endsAt"], zone)
        weekly_wall[r["id"]] = {
            "start": str(a["time"]),
            "end": str(z["time"]),
            "days": (date.fromisoformat(str(z["date"])) - date.fromisoformat(str(a["date"]))).days,
        }
    unfaithful: list[Interval] = []
    time_off: list[TimeOffSpan] = []
    for b in await blocks_between(db, provider_id, search_from, search_to, zone):
        start = clock.ms(b["startsAt"])
        end = clock.ms(b["endsAt"])
        wall = weekly_wall.get(b["id"])
        if wall is None:
            time_off.append({"id": b["id"], "weekly": b["weekly"], "start": start, "end": end, "faithful": True})
            continue
        day = str(zoned_parts(clock.from_ms(start), zone)["date"])
        exact_start = clock.ms(wall_to_instant(day, wall["start"], zone))
        exact_end = clock.ms(wall_to_instant(add_days(day, wall["days"]), wall["end"], zone))
        faithful = exact_start == start and exact_end == end
        if not faithful:
            unfaithful.append({"start": min(start, exact_start) - gap, "end": max(end, exact_end) + gap})
        time_off.append({"id": b["id"], "weekly": True, "start": start, "end": end, "faithful": faithful})
    time_off.sort(key=lambda x: (x["start"], x["end"], x["id"]))
    return time_off, unfaithful


def day_fragments(rule: ActiveRule, day: str, today: str, cuts: list[Interval], lesson: int, courts: list[Court], zone: str, earliest: int) -> list[Fragment]:
    start = clock.ms(wall_to_instant(day, rule["startTime"], zone))
    end = clock.ms(wall_to_instant(day, rule["endTime"], zone))
    if end <= start:
        return []
    rule_cuts = [*cuts, {"start": float("-inf"), "end": start + -(-(earliest - start) // (30 * MINUTE)) * (30 * MINUTE)}] if day == today else cuts
    spans = [s for s in _reduce(rule_cuts, start, end) if s["end"] - s["start"] >= lesson]
    key = f"{rule['ruleRef']}@{day}"
    court = _court_for(rule, courts)
    return [
        {
            "fragmentId": f"f:{clock.iso(clock.from_ms(s['start']))}/{clock.iso(clock.from_ms(s['end']))}@{key}",
            "startsAt": clock.iso(clock.from_ms(s["start"])),
            "endsAt": clock.iso(clock.from_ms(s["end"])),
            "startTime": zoned_parts(clock.from_ms(s["start"]), zone)["time"],
            "endTime": zoned_parts(clock.from_ms(s["end"]), zone)["time"],
            "startOffset": ambiguous_offset(s["start"], zone),
            "endOffset": ambiguous_offset(s["end"], zone),
            "clipped": s["start"] != start or s["end"] != end,
            "bookable": court["state"] == "resolved",
        }
        for s in spans
    ]


def day_occurrences(
    rows_today: list[ActiveRule], day: str, today: str, cuts: list[Interval], minutes: int, courts: list[Court], zone: str, earliest: int
) -> list[Occurrence]:
    lesson = minutes * MINUTE
    occurrences = []
    for rule in rows_today:
        start = clock.ms(wall_to_instant(day, rule["startTime"], zone))
        end = clock.ms(wall_to_instant(day, rule["endTime"], zone))
        occurrences.append(
            {
                "key": f"{rule['ruleRef']}@{day}",
                "ruleRef": rule["ruleRef"],
                "recurrence": rule["recurrence"],
                "collapsed": end <= start,
                "source": {
                    "startsAt": clock.iso(clock.from_ms(start)),
                    "endsAt": clock.iso(clock.from_ms(end)),
                    "startTime": rule["startTime"],
                    "endTime": rule["endTime"],
                    "startOffset": ambiguous_offset(start, zone),
                    "endOffset": ambiguous_offset(end, zone),
                },
                "court": _court_for(rule, courts),
                "fragments": day_fragments(rule, day, today, cuts, lesson, courts, zone, earliest),
            }
        )
    return occurrences


def build_day(spec: DayBuild) -> AvailabilityDay:
    bounds = day_bounds(spec.day, spec.zone)
    day_start = clock.ms(bounds["startsAt"])
    day_end = clock.ms(bounds["endsAt"])
    past = spec.day < spec.today

    def span_of(b: Interval | TimeOffSpan) -> OccupiedSpan:
        return {
            "startsAt": clock.iso(clock.from_ms(b["start"])),
            "endsAt": clock.iso(clock.from_ms(b["end"])),
            "startsBeforeDay": b["start"] < day_start,
            "endsAfterDay": b["end"] > day_end,
            "startOffset": ambiguous_offset(b["start"], spec.zone),
            "endOffset": ambiguous_offset(b["end"], spec.zone),
        }

    busy: list[BusySpan] = [
        {"id": b["id"], "label": HOURS_COPY["busy"], "weekly": b["weekly"], **span_of(b)}
        for b in spec.time_off
        if b["faithful"] and b["start"] < day_end and b["end"] > day_start
    ]
    occupied = [span_of(b) for b in spec.booked if b["start"] < day_end and b["end"] > day_start]
    base: DayBase = {
        "date": spec.day,
        "weekday": weekday_of(spec.day),
        "past": past,
        "startsAt": clock.iso(clock.from_ms(day_start)),
        "endsAt": clock.iso(clock.from_ms(day_end)),
        "busy": busy,
        "occupied": occupied,
    }
    day_unknown = (
        spec.unknown
        or ("rules_overlap" if overlaps_on(spec.rows_today) else None)
        or ("time_off_clock_change" if any(u["start"] < day_end and u["end"] > day_start for u in spec.unfaithful) else None)
    )
    if day_unknown is not None:
        return {**base, "writable": False, "blockable": False, "state": "unknown", "unknownBecause": day_unknown, "occurrences": []}
    cuts: list[Interval] = [{"start": b["start"] - spec.gap, "end": b["end"] + spec.gap} for b in [*spec.booked, *[b for b in spec.time_off if b["faithful"]]]]
    occurrences = (
        []
        if past or spec.minutes is None
        else day_occurrences(spec.rows_today, spec.day, spec.today, cuts, spec.minutes, spec.courts, spec.zone, spec.earliest)
    )
    return {**base, "writable": not past and len(spec.courts) > 0, "blockable": not past, "state": "known", "unknownBecause": None, "occurrences": occurrences}


async def read_availability(
    db: Db, provider_id: str, data: DayRange, now: datetime | None = None, *, project_empty_virtual: bool | None = None
) -> AvailabilityRead:
    at = clock.business_now() if now is None else now
    span_days = (date.fromisoformat(data["to"]) - date.fromisoformat(data["from_"])).days + 1
    if span_days < 1 or span_days > MAX_DAYS:
        raise fail.bad_request(f"Choose 1 to {MAX_DAYS} days.", {"reason": "range_invalid"})
    zone = await provider_time_zone(db, provider_id)
    provider = await repo.load_provider(db, provider_id)
    if provider is None:
        raise RuntimeError("provider is missing")
    resolved = resolve_role(provider, data["role"])
    role = resolved["role"]
    unknown = resolved["unknown"]
    minutes = provider["privateMinutes"] if role == "private" else provider["hittingMinutes"] if role == "hitting" else None
    courts = await list_courts(db, provider_id, active_only=True)
    rules = await repo.list_rules(db, provider_id)
    skips = {f"{k['weekday']}:{k['startTime']}:{k['onDate']}" for k in await repo.list_skips(db, provider_id, data["from_"], data["to"])}
    once_rows = await repo.list_once(db, provider_id, data["from_"], data["to"])
    gap = provider["gapMinutes"] * MINUTE
    range_start = day_bounds(data["from_"], zone)["startsAt"]
    range_end = day_bounds(add_days(data["to"], 1), zone)["startsAt"]
    search_from = clock.from_ms(clock.ms(range_start) - gap)
    search_to = clock.from_ms(clock.ms(range_end) + gap)
    booked = await load_booked(db, provider_id, provider["userId"], search_from, search_to, project_empty_virtual)
    time_off, unfaithful = await load_time_off(db, provider_id, search_from, search_to, zone, gap)
    today = today_in(zone, at)
    earliest = (clock.ms(at) // MINUTE + 1) * MINUTE
    days = [
        build_day(
            DayBuild(
                day=add_days(data["from_"], i),
                zone=zone,
                today=today,
                rows_today=active_on(rules, once_rows, skips, add_days(data["from_"], i)),
                unknown=unknown,
                minutes=minutes,
                courts=courts,
                booked=booked,
                time_off=time_off,
                unfaithful=unfaithful,
                gap=gap,
                earliest=earliest,
            )
        )
        for i in range(span_days)
    ]
    prerequisites = [*([unknown] if unknown is not None else []), *([] if courts else ["courts_none_listed"])]
    capability: Capability = {"allowed": len(prerequisites) == 0, "blockedBy": list(prerequisites)}
    courts_out: Courts = {
        "state": "known" if courts else "confirmed_empty",
        "orderedBy": "name",
        "list": [{"id": c["id"], "name": c["name"]} for c in courts],
    }
    out: AvailabilityRead = {
        "timezone": zone,
        "asOf": clock.iso(at),
        "revision": int(provider["revision"]),
        "role": role,
        "prerequisite": {"step": "offer", "reason": unknown, "role": role} if unknown is not None else None,
        "minimum": {"role": role, "minutes": minutes, "privateMinutes": provider["privateMinutes"], "hittingMinutes": provider["hittingMinutes"]},
        "gapMinutes": provider["gapMinutes"],
        "courts": courts_out,
        "capabilities": {"create": capability, "edit": capability, "remove": capability, "block": {"allowed": True, "blockedBy": []}},
        "days": days,
    }
    return out


async def read_availability_snapshot(
    provider_id: str, from_: str, to: str, role: Literal["private", "hitting"] | None, now: datetime | None = None
) -> AvailabilityRead:
    at = clock.business_now() if now is None else now

    async def body(t: Db) -> AvailabilityRead:
        await t.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        return await read_availability(t, provider_id, {"from_": from_, "to": to, "role": role}, at)

    async with tx() as t:
        return await body(t)
