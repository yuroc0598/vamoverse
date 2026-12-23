from __future__ import annotations

from typing import Any

from app.core.clock import from_ms as _from_ms
from app.core.clock import iso as _iso
from app.core.clock import ms as _ms
from app.core.db import Db
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.availability.repo import write as repo
from app.domains.availability.schemas import AvailabilityEditBody, AvailabilityRemoveBody
from app.domains.availability.service.derive import days_input, personal_spans, read_availability
from app.domains.availability.service.plan import plan_replace
from app.domains.availability.service.wall import day_bounds, wall_to_instant
from app.domains.availability.service.write_common import (
    MESSAGES,
    MINUTE,
    SCAN_WEEKS,
    RefusedError,
    choice_dict,
    court_error,
    gate,
    intent_of,
    overlap,
    parse_ref,
    planner_refusal,
    refuse,
    run,
    short_date,
    to_date,
)
from app.domains.availability.types import (
    AvailabilityDay,
    AvailabilityWrite,
    CourtChoice,
    Interval,
    LoadedTarget,
    Occurrence,
    PlanBody,
    PlanDecision,
    PlanRequest,
    PlanRule,
    RuleRow,
    SourceWindow,
    Span,
    WeeklyHour,
    Window,
    WriteOutcome,
    WriteScope,
)
from app.domains.coaches.service.hours import blocks_between
from app.shared.time import add_days, format_time, today_in, weekday_of, zoned_parts


def _weekly_row(row: dict[str, Any]) -> RuleRow:
    return RuleRow(
        kind="weekly",
        id=row["id"],
        weekday=row["weekday"],
        startTime=row["startTime"],
        endTime=row["endTime"],
        courtId=row["courtId"],
        courtExplicit=row["courtExplicit"],
        startsOn=row["startsOn"],
    )


async def load_rule(t: Db, provider_id: str, rule_ref: str) -> RuleRow | None:
    if rule_ref.startswith("r:"):
        row = await repo.hour_rule_by_id(t, provider_id, rule_ref[2:])
        return _weekly_row(row) if row is not None else None
    if rule_ref.startswith("legacy:"):
        _head, weekday, hh, mm = rule_ref.split(":")
        row = await repo.hour_rule_by_legacy(t, provider_id, int(weekday), f"{hh}:{mm}")
        return _weekly_row(row) if row is not None else None
    if rule_ref.startswith("o:"):
        row = await repo.once_rule_by_id(t, provider_id, rule_ref[2:])
        if row is None:
            return None
        return {
            "kind": "once",
            "id": row["id"],
            "weekday": weekday_of(row["date"]),
            "startTime": row["startTime"],
            "endTime": row["endTime"],
            "courtId": row["courtId"],
            "courtExplicit": row["courtExplicit"],
            "startsOn": row["date"],
        }
    return None


def collision(title: str, kind: str, zone: str, w: Window, day: str, source: str, first_date: str | None = None) -> RefusedError:
    first = day if first_date is None else first_date
    return refuse(
        "conflict",
        "overlaps_available" if kind == "available" else "overlaps_busy",
        "end",
        f"This overlaps {title} at {format_time(_from_ms(w['start']), zone)}{'' if day == first else f' on {short_date(day, zone)}'}.",
        {"kind": kind, "source": source, "startsAt": _iso(_from_ms(w["start"])), "endsAt": _iso(_from_ms(w["end"])), "date": day},
    )


def _window_of(starts_at: str, ends_at: str) -> Interval:
    return {"start": _ms(to_date(starts_at)), "end": _ms(to_date(ends_at))}


def day_collisions(day: AvailabilityDay, zone: str, coming: Interval, others: list[Occurrence], retained: list[Interval], date: str) -> RefusedError | None:
    for o in others:
        w = _window_of(o["source"]["startsAt"], o["source"]["endsAt"])
        if overlap(coming, w):
            return collision("Available", "available", zone, w, date, "available_other")
    for w in retained:
        if overlap(coming, w):
            return collision("Available", "available", zone, w, date, "available_other")
    for entries, source in ((day["busy"], "time_off"), (day["occupied"], "occupied")):
        for b in entries:
            w = _window_of(b["startsAt"], b["endsAt"])
            if overlap(coming, w):
                return collision("Busy", "busy", zone, w, date, source)
    return None


async def weekly_scan(
    ctx: WriteScope, zone: str, user_id: str, day: str, wall: dict[str, str], weekday: int, skip_dates: set[str], except_rule: str | None
) -> RefusedError | None:
    first = add_days(day, 7)
    last = add_days(day, SCAN_WEEKS * 7)
    search_from = day_bounds(first, zone)["startsAt"]
    search_to = day_bounds(add_days(last, 1), zone)["startsAt"]
    sessions = await repo.scan_sessions(ctx["t"], ctx["providerId"], search_from, search_to)
    event_days = await repo.scan_event_days(ctx["t"], ctx["providerId"], search_from, search_to)
    personal = await personal_spans(ctx["t"], user_id, search_from, search_to)
    off = await blocks_between(ctx["t"], ctx["providerId"], search_from, search_to, zone)
    busy: list[SourceWindow] = [
        *[{"start": _ms(x["start"]), "end": _ms(x["end"]), "source": "session"} for x in sessions],
        *[{"start": _ms(x["start"]), "end": _ms(x["end"]), "source": "event_day"} for x in event_days],
        *[{"start": _ms(x["startsAt"]), "end": _ms(x["endsAt"]), "source": "personal_booking"} for x in personal],
        *[{"start": _ms(x["startsAt"]), "end": _ms(x["endsAt"]), "source": "time_off"} for x in off],
    ]
    others = await repo.scan_rules(ctx["t"], ctx["providerId"], weekday)
    onces = await repo.scan_onces(ctx["t"], ctx["providerId"], first, last)
    d = first
    while d <= last:
        if d not in skip_dates:
            w: Interval = {"start": _ms(wall_to_instant(d, wall["start"], zone)), "end": _ms(wall_to_instant(d, wall["end"], zone))}
            hits = sorted([b for b in busy if overlap(w, b)], key=lambda b: b["start"])
            if hits:
                return collision("Busy", "busy", zone, hits[0], d, hits[0]["source"], day)
            for o in others:
                if except_rule is not None and (f"r:{o['id']}" if o["id"] else f"legacy:{o['weekday']}:{o['startTime']}") == except_rule:
                    continue
                if wall["start"] < o["endTime"] and o["startTime"] < wall["end"]:
                    return collision(
                        "Available",
                        "available",
                        zone,
                        {"start": _ms(wall_to_instant(d, o["startTime"], zone)), "end": _ms(wall_to_instant(d, o["endTime"], zone))},
                        d,
                        "available_weekly",
                        day,
                    )
            for o in [x for x in onces if x["date"] == d]:
                if wall["start"] < o["endTime"] and o["startTime"] < wall["end"]:
                    return collision(
                        "Available",
                        "available",
                        zone,
                        {"start": _ms(wall_to_instant(d, o["startTime"], zone)), "end": _ms(wall_to_instant(d, o["endTime"], zone))},
                        d,
                        "available_once",
                        day,
                    )
        d = add_days(d, 7)
    return None


async def insert_pieces(t: Db, provider_id: str, rule_weekday: int, day: str, plan: PlanBody) -> None:
    for row in plan["inserts"]:
        if row["recurrence"] == "weekly":
            await repo.insert_weekly_hour(
                t,
                WeeklyHour(
                    provider_id=provider_id,
                    rule_id=new_id("avr"),
                    weekday=rule_weekday,
                    start_time=row["startTime"],
                    end_time=row["endTime"],
                    court_id=row["court"]["courtId"],
                    explicit=row["court"]["explicit"],
                    anchor=row["anchor"],
                ),
            )
            for skip in row["copySkips"]:
                await repo.add_skip(t, provider_id, rule_weekday, row["startTime"], skip)
        else:
            await repo.insert_once_availability(
                t,
                new_id("avo"),
                provider_id,
                row["date"] if row["date"] is not None else day,
                row["startTime"],
                row["endTime"],
                row["court"]["courtId"],
                row["court"]["explicit"],
            )


async def load_target(ctx: WriteScope, provider_id: str, ref: dict[str, str], occurrence_ref: str, visible: Span) -> LoadedTarget:
    read = await read_availability(ctx["t"], provider_id, days_input(ref["date"], ref["date"], ctx["role"]), ctx["now"])
    day = read["days"][0]
    if day["state"] == "unknown":
        raise refuse("conflict", "day_unknown", "none", MESSAGES["day_unknown"], {"unknownBecause": day["unknownBecause"]})
    if ref["date"] < today_in(read["timezone"], ctx["now"]):
        raise refuse("conflict", "target_past", "none", MESSAGES["target_past"], {"date": ref["date"]})
    occ = next((o for o in day["occurrences"] if o["key"] == occurrence_ref), None)
    if occ is None:
        raise refuse("conflict", "target_not_active_on_date", "none", MESSAGES["target_not_active_on_date"])
    exact = next(
        (f for f in occ["fragments"] if _ms(to_date(f["startsAt"])) == _ms(visible["startsAt"]) and _ms(to_date(f["endsAt"])) == _ms(visible["endsAt"])), None
    )
    if exact is None:
        raise refuse(
            "conflict",
            "stale_fragment",
            "none",
            MESSAGES["stale_fragment"],
            {
                "requested": {"startsAt": _iso(visible["startsAt"]), "endsAt": _iso(visible["endsAt"])},
                "current": [{"startsAt": f["startsAt"], "endsAt": f["endsAt"]} for f in occ["fragments"]],
            },
        )
    row = await load_rule(ctx["t"], provider_id, occ["ruleRef"])
    if row is None:
        raise refuse("conflict", "target_not_active_on_date", "none", MESSAGES["target_not_active_on_date"])
    return {"day": day, "occ": occ, "row": row, "read": read}


async def decide_plan(plan: PlanDecision) -> dict[str, Any]:
    day = plan.target["day"]
    occ = plan.target["occ"]
    row = plan.target["row"]
    read = plan.target["read"]
    skip_dates = set(await repo.skip_dates(plan.ctx["t"], plan.provider_id, row["weekday"], row["startTime"])) if row["kind"] == "weekly" else set()
    rule: PlanRule = {
        "recurrence": row["kind"],
        "startTime": row["startTime"],
        "endTime": row["endTime"],
        "anchor": row["startsOn"] if row["kind"] == "weekly" else None,
        "skips": sorted(skip_dates),
        "court": intent_of(row),
    }
    request: PlanRequest = {
        "zone": plan.zone,
        "date": plan.ref["date"],
        "rule": rule,
        "scope": plan.scope,
        "visible": plan.visible,
        "next": plan.coming,
        "court": plan.choice,
    }
    planned = plan_replace(request)
    if not planned["ok"]:
        raise planner_refusal(planned["refusal"])
    if plan.coming is not None:
        minutes = read["minimum"]["minutes"] if read["minimum"]["minutes"] is not None else 0
        if (_ms(plan.coming["endsAt"]) - _ms(plan.coming["startsAt"])) / MINUTE < minutes:
            raise refuse("bad_request", "below_minimum", "end", f"Pick at least {minutes} minutes.", {"minutes": minutes, "role": read["role"]})
        if _ms(plan.coming["startsAt"]) <= _ms(plan.ctx["now"]):
            raise refuse("bad_request", "start_passed", "start", MESSAGES["start_passed"])
        bad = await court_error(plan.ctx, plan.choice)
        if bad is not None:
            raise bad
        rule_start = _ms(wall_to_instant(plan.ref["date"], row["startTime"], plan.zone))
        rule_end = _ms(wall_to_instant(plan.ref["date"], row["endTime"], plan.zone))
        kept: list[Interval] = [{"start": rule_start, "end": _ms(plan.visible["startsAt"])}, {"start": _ms(plan.visible["endsAt"]), "end": rule_end}]
        retained = [w for w in kept if w["end"] > w["start"]]
        others = [o for o in day["occurrences"] if o["key"] != occ["key"]]
        hit = day_collisions(day, plan.zone, {"start": _ms(plan.coming["startsAt"]), "end": _ms(plan.coming["endsAt"])}, others, retained, plan.ref["date"])
        if hit is not None:
            raise hit
        if row["kind"] == "weekly" and plan.scope == "every_week":
            wall = {"start": str(zoned_parts(plan.coming["startsAt"], plan.zone)["time"]), "end": str(zoned_parts(plan.coming["endsAt"], plan.zone)["time"])}
            scan = await weekly_scan(plan.ctx, plan.zone, plan.user_id, plan.ref["date"], wall, row["weekday"], skip_dates, occ["ruleRef"])
            if scan is not None:
                raise scan
    return planned


async def commit_plan(ctx: WriteScope, provider_id: str, date: str, row: RuleRow, planned: dict[str, Any]) -> None:
    plan = planned["plan"]
    if row["kind"] == "weekly":
        if plan["addSkip"] is not None:
            if not row["id"]:
                await repo.assign_hour_id(ctx["t"], provider_id, row["weekday"], new_id("avr"), row["startTime"])
            await repo.add_skip(ctx["t"], provider_id, row["weekday"], row["startTime"], plan["addSkip"])
        if plan["deleteRule"]:
            await repo.delete_hours_rule(ctx["t"], provider_id, row["weekday"], row["startTime"])
    elif plan["deleteRule"]:
        await repo.delete_once_rule(ctx["t"], provider_id, row["id"])
    await insert_pieces(ctx["t"], provider_id, row["weekday"], date, plan)
    await repo.bump_revision(ctx["t"], provider_id)


async def change(provider_id: str, occurrence_ref: str, data: AvailabilityEditBody | AvailabilityRemoveBody) -> AvailabilityWrite:
    edit = data if isinstance(data, AvailabilityEditBody) else None
    gate(
        [
            ("visible.startsAt", data.visible.starts_at),
            ("visible.endsAt", data.visible.ends_at),
            ("next.startsAt", edit.next.starts_at if edit is not None else None),
            ("next.endsAt", edit.next.ends_at if edit is not None else None),
        ]
    )
    ref = parse_ref(occurrence_ref)
    if ref is None:
        raise fail.bad_request(MESSAGES["target_not_active_on_date"], {"reason": "target_not_active_on_date", "field": "none"})
    visible: Span = {"startsAt": to_date(data.visible.starts_at), "endsAt": to_date(data.visible.ends_at)}
    coming: Span | None = {"startsAt": to_date(edit.next.starts_at), "endsAt": to_date(edit.next.ends_at)} if edit is not None else None
    day_range = {"from": data.range.from_, "to": data.range.to} if data.range is not None else None

    async def body(ctx: WriteScope, zone: str, user_id: str) -> WriteOutcome:
        target = await load_target(ctx, provider_id, ref, occurrence_ref, visible)
        choice: CourtChoice = choice_dict(edit.court) if edit is not None else {"mode": "default", "courtId": None}
        planned = await decide_plan(
            PlanDecision(
                ctx=ctx,
                provider_id=provider_id,
                user_id=user_id,
                zone=zone,
                ref=ref,
                scope=data.scope,
                choice=choice,
                visible=visible,
                coming=coming,
                target=target,
            )
        )
        if planned.get("noOpCandidate"):
            return {"unchanged": True}
        await commit_plan(ctx, provider_id, ref["date"], target["row"], planned)
        return {"unchanged": False}

    return await run(provider_id, ref["date"], data.revision, data.role, day_range, body)


async def edit_availability(provider_id: str, occurrence_ref: str, data: AvailabilityEditBody) -> AvailabilityWrite:
    return await change(provider_id, occurrence_ref, data)


async def remove_availability(provider_id: str, occurrence_ref: str, data: AvailabilityRemoveBody) -> AvailabilityWrite:
    return await change(provider_id, occurrence_ref, data)
