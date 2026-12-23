from datetime import datetime
from typing import Any

from app.core import clock
from app.domains.availability.service.wall import wall_to_instant
from app.domains.availability.types import (
    BoundaryRole,
    CourtChoice,
    CourtIntent,
    Endpoint,
    HourInput,
    HourRefusal,
    HoursChanges,
    HoursDiff,
    PlannedInsert,
    PlanRefusal,
    PlanRequest,
    PlanResult,
    StoredHour,
)
from app.shared.time import zoned_parts
from app.shared.time_base import ZonedParts

MINUTE = 60_000


def _wall_of(instant: datetime, zone: str) -> ZonedParts:
    return zoned_parts(instant, zone)


def boundary(zone: str, date: str, instant: datetime, field: Endpoint, role: BoundaryRole) -> PlanRefusal | None:
    parts = _wall_of(instant, zone)
    if parts["date"] != date:
        return {"reason": "boundary_outside_day", "field": field, "role": role, "instant": clock.iso(instant), "wall": f"{parts['date']} {parts['time']}"}
    if wall_to_instant(date, parts["time"], zone) != instant:
        return {"reason": "fold_unrepresentable", "field": field, "role": role, "instant": clock.iso(instant), "wall": parts["time"]}
    return None


def _unaligned(req: PlanRequest) -> dict[str, Any] | None:
    nxt = req["next"]
    endpoints: list[tuple[str, Any]] = [
        ("next.startsAt", nxt["startsAt"] if nxt is not None else None),
        ("next.endsAt", nxt["endsAt"] if nxt is not None else None),
        ("visible.startsAt", req["visible"]["startsAt"]),
        ("visible.endsAt", req["visible"]["endsAt"]),
    ]
    for field, at in endpoints:
        if at is not None and not isinstance(at, datetime):
            return {"reason": "not_minute_aligned", "field": field, "instant": "invalid"}
        if at is not None and clock.ms(at) % MINUTE != 0:
            return {"reason": "not_minute_aligned", "field": field, "instant": clock.iso(at)}
    return None


def _same_court(a: CourtIntent, b: CourtIntent) -> bool:
    return a["explicit"] == b["explicit"] and a["courtId"] == b["courtId"]


def _choice_intent(choice: CourtChoice) -> CourtIntent:
    if choice.get("mode") == "explicit":
        return {"explicit": True, "courtId": choice.get("courtId")}
    return {"explicit": False, "courtId": None}


def plan_replace(req: PlanRequest) -> PlanResult:
    zone = req["zone"]
    date = req["date"]
    rule = req["rule"]
    scope = req["scope"]
    visible = req["visible"]
    next_ = req["next"]
    misaligned = _unaligned(req)
    if misaligned is not None:
        return {"ok": False, "refusal": misaligned}
    if scope == "every_week" and rule["recurrence"] != "weekly":
        return {"ok": False, "refusal": {"reason": "scope_unsupported"}}
    if visible["endsAt"] <= visible["startsAt"]:
        return {"ok": False, "refusal": {"reason": "end_before_start", "field": "visible.endsAt"}}
    if next_ is not None and next_["endsAt"] <= next_["startsAt"]:
        return {"ok": False, "refusal": {"reason": "end_before_start", "field": "next.endsAt"}}
    rule_start = wall_to_instant(date, rule["startTime"], zone)
    rule_end = wall_to_instant(date, rule["endTime"], zone)
    if visible["startsAt"] < rule_start or visible["endsAt"] > rule_end:
        return {
            "ok": False,
            "refusal": {"reason": "visible_outside_source", "field": "visible.startsAt" if visible["startsAt"] < rule_start else "visible.endsAt"},
        }
    has_prefix = visible["startsAt"] > rule_start
    has_suffix = visible["endsAt"] < rule_end
    checks = [
        boundary(zone, date, next_["startsAt"], "next.startsAt", "new_endpoint") if next_ is not None else None,
        boundary(zone, date, next_["endsAt"], "next.endsAt", "new_endpoint") if next_ is not None else None,
        boundary(zone, date, visible["startsAt"], "visible.startsAt", "retained_prefix_end") if has_prefix else None,
        boundary(zone, date, visible["endsAt"], "visible.endsAt", "retained_suffix_start") if has_suffix else None,
    ]
    found = [c for c in checks if c is not None]
    refusal = next((c for c in found if c["reason"] == "fold_unrepresentable"), found[0] if found else None)
    if refusal is not None:
        return {"ok": False, "refusal": refusal}
    court = _choice_intent(req["court"])
    if (
        next_ is not None
        and scope == ("every_week" if rule["recurrence"] == "weekly" else "once")
        and next_["startsAt"] == visible["startsAt"]
        and next_["endsAt"] == visible["endsAt"]
        and _same_court(court, rule["court"])
    ):
        return {"ok": True, "plan": None, "noOpCandidate": True}
    every = rule["recurrence"] == "weekly" and scope == "every_week"

    def row(start_time: str, end_time: str, intent: CourtIntent) -> PlannedInsert:
        return {
            "recurrence": "weekly" if every else "once",
            "date": None if every else date,
            "anchor": rule["anchor"] if every else None,
            "startTime": start_time,
            "endTime": end_time,
            "court": intent,
            "copySkips": list(rule["skips"]) if every else [],
        }

    inserts: list[PlannedInsert] = []
    if has_prefix:
        inserts.append(row(rule["startTime"], _wall_of(visible["startsAt"], zone)["time"], rule["court"]))
    if next_ is not None:
        inserts.append(row(_wall_of(next_["startsAt"], zone)["time"], _wall_of(next_["endsAt"], zone)["time"], court))
    if has_suffix:
        inserts.append(row(_wall_of(visible["endsAt"], zone)["time"], rule["endTime"], rule["court"]))
    return {
        "ok": True,
        "noOpCandidate": False,
        "plan": {
            "preValidation": True,
            "deleteRule": every or rule["recurrence"] == "once",
            "addSkip": date if rule["recurrence"] == "weekly" and scope == "once" else None,
            "inserts": inserts,
        },
    }


def next_court_intent(stored: StoredHour | None, court_id: str | None) -> CourtIntent:
    if court_id:
        return {"explicit": True, "courtId": court_id}
    if stored is not None and stored["courtExplicit"] and stored["courtId"] is None:
        return {"explicit": True, "courtId": None}
    return {"explicit": False, "courtId": None}


def _key_of(weekday: int, start_time: str) -> str:
    return f"{weekday}:{start_time}"


def diff_hours(stored: list[StoredHour], data: list[HourInput], skip_counts: dict[str, int]) -> HoursDiff:
    old = {_key_of(h["weekday"], h["startTime"]): h for h in stored}
    wanted = {_key_of(h["weekday"], h["startTime"]): h for h in data}
    diff: HoursChanges = {"blocked": False, "keep": [], "update": [], "insert": [], "remove": []}
    refusals: list[HourRefusal] = []
    for key, h in old.items():
        skips = skip_counts.get(key, 0)
        want = wanted.get(key)
        if want is None:
            diff["remove"].append({"weekday": h["weekday"], "startTime": h["startTime"]})
            if skips > 0:
                refusals.append({"weekday": h["weekday"], "startTime": h["startTime"], "endTime": h["endTime"], "skips": skips})
        elif want["endTime"] != h["endTime"] and skips > 0:
            refusals.append({"weekday": h["weekday"], "startTime": h["startTime"], "endTime": h["endTime"], "skips": skips})
    if refusals:
        return {"blocked": True, "refusals": refusals}
    for key, want in wanted.items():
        h = old.get(key)
        court = next_court_intent(h, want.get("courtId"))
        if h is None:
            diff["insert"].append({"weekday": want["weekday"], "startTime": want["startTime"], "endTime": want["endTime"], "court": court})
        elif want["endTime"] != h["endTime"] or court["explicit"] != bool(h["courtExplicit"] or h["courtId"] is not None) or court["courtId"] != h["courtId"]:
            diff["update"].append({"weekday": want["weekday"], "startTime": want["startTime"], "endTime": want["endTime"], "court": court})
        else:
            diff["keep"].append(want)
    return diff
