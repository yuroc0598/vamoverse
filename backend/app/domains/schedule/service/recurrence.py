from __future__ import annotations

from datetime import timedelta
from typing import TYPE_CHECKING

from app.shared import time as t

if TYPE_CHECKING:
    from app.domains.schedule.types import Occurrence, RecurrenceSpec

GENERATION_HORIZON_DAYS = 84


def _days_between(a: str, b: str) -> int:
    from datetime import date

    def _d(s: str) -> date:
        return date(int(s[0:4]), int(s[5:7]), int(s[8:10]))

    return (_d(b) - _d(a)).days


def _week_index(anchor: str, date: str) -> int:
    return (_days_between(anchor, date) + t.weekday_of(anchor)) // 7


def _slots_on(spec: RecurrenceSpec, date: str) -> list[Occurrence]:
    out: list[Occurrence] = []
    for i in range(spec["slotsPerDay"]):
        start = t.add_minutes_to_time(spec["startTime"], i * spec["durationMinutes"])
        starts_at = t.zoned_to_utc(date, start, spec["timezone"])
        ends_at = starts_at + timedelta(milliseconds=spec["durationMinutes"] * 60_000)
        if starts_at < t.zoned_to_utc(t.add_days(date, 1), "00:00", spec["timezone"]):
            out.append({"startsAt": starts_at, "endsAt": ends_at})
    return out


def check_ends_by_midnight(spec: RecurrenceSpec) -> None:
    from app.domains.bookings.service.request_offers import check_midnight

    last = _slots_on(spec, spec["startDate"])[-1]
    check_midnight(last["startsAt"], last["endsAt"], spec["timezone"])


def expand(spec: RecurrenceSpec, from_: str, through: str) -> list[Occurrence]:
    first = from_ if from_ > spec["startDate"] else spec["startDate"]
    last = spec["endDate"] if spec["endDate"] and spec["endDate"] < through else through
    if first > last:
        return []
    if not (spec["repeatWeekdays"] or []):
        if spec["startDate"] >= first and spec["startDate"] <= last:
            return _slots_on(spec, spec["startDate"])
        return []
    weekdays = set(spec["repeatWeekdays"] or [])
    out: list[Occurrence] = []
    date = first
    while date <= last:
        if t.weekday_of(date) in weekdays and _week_index(spec["startDate"], date) % spec["repeatEveryWeeks"] == 0:
            out.extend(_slots_on(spec, date))
        date = t.add_days(date, 1)
    return out
