from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from app.core.clock import from_ms as _from_ms
from app.core.clock import iso as _iso
from app.core.clock import ms as _ms
from app.core.ids import new_id
from app.domains.availability.repo import write as repo

if TYPE_CHECKING:
    from app.domains.availability.service.write_common import RefusedError
    from app.domains.availability.types import Expansion


from app.domains.availability.schemas import AvailabilityBlock
from app.domains.availability.service.derive import personal_spans
from app.domains.availability.service.plan import boundary
from app.domains.availability.service.wall import wall_to_instant
from app.domains.availability.service.write_common import MESSAGES, SCAN_WEEKS, gate, overlap, planner_refusal, refuse, run, short_date, to_date
from app.domains.availability.types import AvailabilityWrite, DatedWindow, Endpoint, SeenWindow, WriteOutcome, WriteScope
from app.domains.coaches.service.hours import blocks_between
from app.shared.time import add_days, format_time, weekday_of, zoned_parts, zoned_to_utc


def expansion(first: datetime, last: datetime, day: str, weekly: bool, until: str | None, zone: str) -> Expansion:
    start_wall = zoned_parts(first, zone)
    end_wall = zoned_parts(last, zone)
    start_time = str(start_wall["time"])
    end_time = str(end_wall["time"])
    day_offset = (datetime.fromisoformat(f"{end_wall['date']}T00:00:00+00:00") - datetime.fromisoformat(f"{start_wall['date']}T00:00:00+00:00")).days
    elapsed = _ms(last) - _ms(first)
    if not weekly:
        return {"occurrences": [{"date": day, "start": _ms(first), "end": _ms(last)}], "faithful": True}
    horizon = add_days(day, SCAN_WEEKS * 7)
    stop = until if until is not None and until < horizon else horizon
    occurrences: list[DatedWindow] = []
    faithful = True
    d = day
    while d <= stop:
        start = _ms(zoned_to_utc(d, start_time, zone))
        end = start + elapsed
        if start != _ms(wall_to_instant(d, start_time, zone)) or end != _ms(wall_to_instant(add_days(d, day_offset), end_time, zone)):
            faithful = False
        occurrences.append({"date": d, "start": start, "end": end})
        d = add_days(d, 7)
    return {"occurrences": occurrences, "faithful": faithful}


async def block_conflict(ctx: WriteScope, zone: str, user_id: str, occurrences: list[DatedWindow], first_date: str) -> RefusedError | None:
    search_from = _from_ms(min(o["start"] for o in occurrences))
    search_to = _from_ms(max(o["end"] for o in occurrences))
    t = ctx["t"]
    own = await repo.block_sessions(t, ctx["providerId"], search_from, search_to)
    personal = await personal_spans(t, user_id, search_from, search_to)
    off = await blocks_between(t, ctx["providerId"], search_from, search_to, zone)
    dates = [o["date"] for o in occurrences]
    rules = await repo.block_rules(t, ctx["providerId"])
    skip_set = {f"{k['weekday']}:{k['startTime']}:{k['onDate']}" for k in await repo.block_skips(t, ctx["providerId"], dates)}
    onces = await repo.block_onces(t, ctx["providerId"], dates)
    for o in occurrences:
        found: list[SeenWindow] = [
            *[
                {
                    "start": _ms(x["start"]),
                    "end": _ms(x["end"]),
                    "title": x["title"] if x["title"] is not None else "Busy",
                    "kind": "booked" if x["title"] else "busy",
                }
                for x in own
            ],
            *[{"start": _ms(x["startsAt"]), "end": _ms(x["endsAt"]), "title": "Busy", "kind": "busy"} for x in personal],
            *[{"start": _ms(x["startsAt"]), "end": _ms(x["endsAt"]), "title": "Busy", "kind": "busy"} for x in off],
        ]
        seen = sorted([x for x in found if overlap(o, x)], key=lambda x: x["start"])
        hit = seen[0] if seen else None
        if hit is None:
            wd = weekday_of(o["date"])
            nearby: list[SeenWindow] = [
                *[
                    {
                        "start": _ms(wall_to_instant(o["date"], r["startTime"], zone)),
                        "end": _ms(wall_to_instant(o["date"], r["endTime"], zone)),
                        "title": "Available",
                        "kind": "available",
                    }
                    for r in rules
                    if r["weekday"] == wd
                    and (not r["startsOn"] or o["date"] >= r["startsOn"])
                    and f"{r['weekday']}:{r['startTime']}:{o['date']}" not in skip_set
                ],
                *[
                    {
                        "start": _ms(wall_to_instant(o["date"], r["startTime"], zone)),
                        "end": _ms(wall_to_instant(o["date"], r["endTime"], zone)),
                        "title": "Available",
                        "kind": "available",
                    }
                    for r in onces
                    if r["date"] == o["date"]
                ],
            ]
            candidates = sorted([x for x in nearby if overlap(o, x)], key=lambda x: x["start"])
            hit = candidates[0] if candidates else None
        if hit is not None:
            reason = "overlaps_booked" if hit["kind"] == "booked" else "overlaps_available" if hit["kind"] == "available" else "overlaps_busy"
            suffix = "" if o["date"] == first_date else f" on {short_date(o['date'], zone)}"
            return refuse(
                "conflict",
                reason,
                "end",
                f"This overlaps {hit['title']} at {format_time(_from_ms(hit['start']), zone)}{suffix}.",
                {"kind": hit["kind"], "title": hit["title"], "startsAt": _iso(_from_ms(hit["start"])), "endsAt": _iso(_from_ms(hit["end"])), "date": o["date"]},
            )
    return None


async def block_availability(provider_id: str, data: AvailabilityBlock) -> AvailabilityWrite:
    gate([("next.startsAt", data.starts_at), ("next.endsAt", data.ends_at)])
    starts = to_date(data.starts_at)
    ends = to_date(data.ends_at)
    weekly = data.recurrence == "weekly"
    day_range = {"from": data.range.from_, "to": data.range.to} if data.range is not None else None

    async def body(ctx: WriteScope, zone: str, user_id: str) -> WriteOutcome:
        if _ms(ends) <= _ms(starts):
            raise refuse("bad_request", "end_before_start", "end", "Pick an end time after the start.")
        if data.until is not None and not weekly:
            raise refuse("bad_request", "scope_unsupported", "recurrence", MESSAGES["scope_unsupported"], {"recurrence": data.recurrence})
        if data.until is not None and data.until < add_days(data.date, 7):
            raise refuse("bad_request", "until_too_early", "until", "Pick a date at least one week after the first block.", {"until": data.until})
        endpoints: list[tuple[datetime, Endpoint]] = [(starts, "next.startsAt"), (ends, "next.endsAt")]
        for value, field in endpoints:
            parts = zoned_parts(value, zone)
            if parts["date"] != data.date:
                bad = boundary(zone, data.date, value, field, "new_endpoint")
                if bad is not None:
                    raise planner_refusal(bad)
        if _ms(starts) <= _ms(ctx["now"]):
            raise refuse("bad_request", "start_passed", "start", MESSAGES["start_passed"])
        if weekly and _ms(ends) - _ms(starts) > 24 * 3_600_000:
            raise refuse("bad_request", "end_before_start", "end", "Pick an end time after the start.")
        plan = expansion(starts, ends, data.date, weekly, data.until, zone)
        if not plan["faithful"]:
            raise refuse(
                "bad_request", "weekly_clock_change", "recurrence", "This time can’t repeat every week across a clock change.", {"recurrence": data.recurrence}
            )
        hit = await block_conflict(ctx, zone, user_id, plan["occurrences"], data.date)
        if hit is not None:
            raise hit
        await repo.insert_time_off(ctx["t"], new_id("blk"), provider_id, starts, ends, weekly, data.until if weekly else None, data.note)
        await repo.bump_revision(ctx["t"], provider_id)
        return {"unchanged": False}

    return await run(provider_id, data.date, data.revision, data.role, day_range, body, needs_length=False)
