from datetime import date as _date
from datetime import datetime

from app.core.clock import business_now
from app.core.clock import ms as _ms
from app.core.db import Db, tx
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.availability.repo import write as repo
from app.domains.availability.schemas import AvailabilityAdd, AvailabilityGap
from app.domains.availability.service.derive import days_input, read_availability, read_availability_snapshot
from app.domains.availability.service.plan import boundary
from app.domains.availability.service.write_block import block_availability
from app.domains.availability.service.write_common import (
    MAX_DAYS,
    MESSAGES,
    RefusedError,
    choice_dict,
    court_error,
    gate,
    lock,
    planner_refusal,
    refuse,
    run,
    to_date,
)
from app.domains.availability.service.write_edit import day_collisions, edit_availability, remove_availability, weekly_scan
from app.domains.availability.types import AvailabilityWrite, Endpoint, GapRead, Interval, WeeklyHour, WriteOutcome, WriteScope
from app.domains.coaches.service.profile import provider_time_zone
from app.shared.time import today_in, weekday_of, zoned_parts

__all__ = ["block_availability", "edit_availability", "remove_availability"]


async def add_availability(provider_id: str, data: AvailabilityAdd) -> AvailabilityWrite:
    gate([("next.startsAt", data.starts_at), ("next.endsAt", data.ends_at)])
    starts = to_date(data.starts_at)
    ends = to_date(data.ends_at)
    day_range = {"from": data.range.from_, "to": data.range.to} if data.range is not None else None

    async def body(ctx: WriteScope, zone: str, user_id: str) -> WriteOutcome:
        if _ms(ends) <= _ms(starts):
            raise refuse("bad_request", "end_before_start", "end", MESSAGES["end_before_start"])
        endpoints: list[tuple[datetime, Endpoint]] = [(starts, "next.startsAt"), (ends, "next.endsAt")]
        for value, field in endpoints:
            bad = boundary(zone, data.date, value, field, "new_endpoint")
            if bad is not None:
                raise planner_refusal(bad)
        read = await read_availability(ctx["t"], provider_id, days_input(data.date, data.date, ctx["role"]), ctx["now"])
        day = read["days"][0]
        if day["state"] == "unknown":
            raise refuse("conflict", "day_unknown", "none", MESSAGES["day_unknown"], {"unknownBecause": day["unknownBecause"]})
        minutes = read["minimum"]["minutes"] if read["minimum"]["minutes"] is not None else 0
        if (_ms(ends) - _ms(starts)) / 60_000 < minutes:
            raise refuse("bad_request", "below_minimum", "end", f"Pick at least {minutes} minutes.", {"minutes": minutes, "role": read["role"]})
        if _ms(starts) <= _ms(ctx["now"]):
            raise refuse("bad_request", "start_passed", "start", MESSAGES["start_passed"])
        bad = await court_error(ctx, data.court)
        if bad is not None:
            raise bad
        coming: Interval = {"start": _ms(starts), "end": _ms(ends)}
        hit = day_collisions(day, zone, coming, day["occurrences"], [], data.date)
        if hit is not None:
            raise hit
        wall = {"start": str(zoned_parts(starts, zone)["time"]), "end": str(zoned_parts(ends, zone)["time"])}
        weekday = weekday_of(data.date)
        choice = choice_dict(data.court)
        if data.recurrence == "weekly":
            scan = await weekly_scan(ctx, zone, user_id, data.date, wall, weekday, set(), None)
            if scan is not None:
                raise scan
            await repo.insert_weekly_hour(
                ctx["t"],
                WeeklyHour(
                    provider_id=provider_id,
                    rule_id=new_id("avr"),
                    weekday=weekday,
                    start_time=wall["start"],
                    end_time=wall["end"],
                    court_id=choice["courtId"],
                    explicit=choice["mode"] == "explicit",
                    anchor=data.date,
                ),
            )
        else:
            await repo.insert_once_availability(
                ctx["t"], new_id("avo"), provider_id, data.date, wall["start"], wall["end"], choice["courtId"], choice["mode"] == "explicit"
            )
        await repo.bump_revision(ctx["t"], provider_id)
        return {"unchanged": False}

    return await run(provider_id, data.date, data.revision, data.role, day_range, body)


def gap_window(day_range: dict[str, str] | None, zone: str, now: datetime) -> dict[str, str]:
    if day_range is None:
        today = today_in(zone, now)
        return {"from": today, "to": today}
    span_days = (_date.fromisoformat(day_range["to"]) - _date.fromisoformat(day_range["from"])).days + 1
    if span_days < 1 or span_days > MAX_DAYS:
        raise fail.bad_request(f"Choose 1 to {MAX_DAYS} days to show.", {"reason": "range_invalid", "field": "none"})
    return day_range


async def set_availability_gap(db: Db, provider_id: str, data: AvailabilityGap) -> GapRead:
    window = gap_window(
        {"from": data.range.from_, "to": data.range.to} if data.range is not None else None, await provider_time_zone(db, provider_id), business_now()
    )
    try:

        async def framed(t: Db) -> bool:
            ctx: WriteScope = {"t": t, "providerId": provider_id, "role": data.role}
            await lock(ctx, data.revision)
            current = await repo.current_gap(t, provider_id)
            if current == data.gap_minutes:
                return True
            await repo.set_gap(t, provider_id, data.gap_minutes)
            return False

        async with tx() as t:
            unchanged = await framed(t)
    except Exception as e:
        if isinstance(e, RefusedError):
            read = await read_availability_snapshot(provider_id, window["from"], window["to"], data.role, business_now())
            details = {
                "reason": e.refusal["reason"],
                "field": e.refusal["field"],
                **{k: v for k, v in e.refusal.items() if k not in ("code", "reason", "field", "message")},
                **read,
            }
            if e.refusal["code"] == "conflict":
                raise fail.conflict(e.refusal["message"], details) from None
            raise fail.bad_request(e.refusal["message"], details) from None
        raise
    read = await read_availability_snapshot(provider_id, window["from"], window["to"], data.role, business_now())
    return {"unchanged": unchanged, **read}
