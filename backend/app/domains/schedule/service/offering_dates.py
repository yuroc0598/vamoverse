from __future__ import annotations

from collections.abc import Callable, Sequence
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, NamedTuple

from app.domains.schedule.service.offerings import to_spec
from app.domains.schedule.service.recurrence import expand
from app.shared import time as ttime

if TYPE_CHECKING:
    from app.domains.schedule.types import Occurrence, Offering, PlacedDate, SeriesDate


class Placing(NamedTuple):
    placed: dict[str, PlacedDate]
    stuck: dict[str, datetime]


def _place_in_week(weekday: int) -> int:
    return (weekday + 6) % 7


def _week_of(day: str) -> str:
    return ttime.add_days(day, -_place_in_week(ttime.weekday_of(day)))


def _weekdays(offering: Offering) -> set[int]:
    return set(offering["repeatWeekdays"] or [ttime.weekday_of(offering["startDate"])])


def _runs_on(offering: Offering, day: str) -> bool:
    return bool(expand(to_spec(offering), day, day))


def _day_of(at: datetime, offering: Offering) -> str:
    return str(ttime.zoned_parts(at, offering["timezone"])["date"])


def on_day(current: Offering, new: Offering, starts_at: datetime, ends_at: datetime, day: str) -> tuple[datetime, datetime]:
    own = str(ttime.zoned_parts(starts_at, current["timezone"])["time"])
    start = ttime.zoned_to_utc(day, own if new["startTime"][:5] == current["startTime"][:5] else new["startTime"][:5], current["timezone"])
    longer = new["durationMinutes"] != current["durationMinutes"]
    return start, start + (timedelta(minutes=new["durationMinutes"]) if longer else ends_at - starts_at)


def stuck_line(was: datetime, wanted: datetime, now: datetime, tz: str) -> str:
    if wanted <= now:
        return f"Today’s lesson stays at {ttime.format_time(was, tz)} because {ttime.format_time(wanted, tz)} has already passed."
    day = ttime.format_date_time(was, tz, {"weekday": None, "hour": None, "minute": None})
    return f"{day} stays at {ttime.format_time(was, tz)} because {ttime.format_time(wanted, tz)} is already taken that day."


class _Series:
    def __init__(self, current: Offering, new: Offering, occurrences: Sequence[Occurrence], dates: Sequence[SeriesDate], now: datetime) -> None:
        self.current, self.new, self.dates, self.now = current, new, dates, now
        self.slots = {_day_of(slot["startsAt"], current): slot["startsAt"] for slot in occurrences}
        self.own = {date["id"]: _day_of(date["startsAt"], current) for date in dates}
        self.home = {date["id"]: _day_of(date["originalStartsAt"] or date["startsAt"], current) for date in dates}
        self.placed: dict[str, PlacedDate] = {}
        self.stuck: dict[str, datetime] = {}

    def leaves(self, date: SeriesDate) -> bool:
        current, new, own, home = self.current, self.new, self.own[date["id"]], self.home[date["id"]]
        if new["endDate"] and new["endDate"] != current["endDate"] and own > new["endDate"]:
            return True
        if _runs_on(new, own) or _runs_on(new, home):
            return False
        if not new["repeatWeekdays"]:
            return bool(current["repeatWeekdays"]) or _runs_on(current, home)
        return _runs_on(current, home) or (new["startDate"] != current["startDate"] and own < new["startDate"])

    def wanted(self, date: SeriesDate, day: str) -> tuple[datetime, datetime]:
        return on_day(self.current, self.new, date["startsAt"], date["endsAt"], day)

    def later(self, date: SeriesDate) -> tuple[bool, bool, bool]:
        return not date["booked"], self.wanted(date, self.own[date["id"]])[0] != date["startsAt"], date["originalStartsAt"] is not None

    def stay(self, date: SeriesDate) -> None:
        start, end = self.wanted(date, self.own[date["id"]])
        taken = any(other["startsAt"] == start for other in self.placed.values())
        if taken and not date["booked"]:
            return
        if taken or start <= self.now:
            self.stuck[date["id"]] = start
            start, end = date["startsAt"], date["startsAt"] + (end - start)
        self.placed[date["id"]] = {"startsAt": start, "endsAt": end, "originalStartsAt": date["originalStartsAt"], "detached": date["detached"]}

    def _there(self, day: str, start: datetime) -> list[SeriesDate]:
        there = [date for date in self.dates if date["id"] in self.placed]
        return [date for date in there if self.placed[date["id"]]["startsAt"] == start or self.own[date["id"]] == self.home[date["id"]] == day]

    def go(self, date: SeriesDate, days: Sequence[str]) -> None:
        for day in days:
            if day not in self.slots:
                continue
            slot = self.slots[day]
            start, end = self.wanted(date, day)
            if start <= self.now:
                start, end = slot, slot + (end - start)
            there = self._there(day, start)
            if any(other["booked"] for other in there):
                continue
            for other in there:
                del self.placed[other["id"]]
                self.stuck.pop(other["id"], None)
            alone = start != slot
            self.own[date["id"]] = self.home[date["id"]] = day
            self.placed[date["id"]] = {
                "startsAt": start,
                "endsAt": end,
                "originalStartsAt": slot if alone else None,
                "detached": date["detached"] or alone,
            }
            return

    def ways(self) -> list[Callable[[str], Sequence[str]]]:
        was, now = _weekdays(self.current), _weekdays(self.new)
        instead = dict(zip(sorted(was - now, key=_place_in_week), sorted(now - was, key=_place_in_week), strict=False))

        def _day_instead(id: str, week: str) -> list[str]:
            weekday = instead.get(ttime.weekday_of(self.home[id]))
            return [] if weekday is None else [ttime.add_days(week, _place_in_week(weekday))]

        def _days_in(week: str) -> list[str]:
            return [day for day in self.slots if _week_of(day) == week]

        found: list[Callable[[str], Sequence[str]]] = [
            lambda id: _day_instead(id, _week_of(self.home[id])),
            lambda id: _days_in(_week_of(self.home[id])),
            lambda id: _day_instead(id, _week_of(self.own[id])),
            lambda id: _days_in(_week_of(self.own[id])),
        ]
        return found if self.current["repeatWeekdays"] and self.new["repeatWeekdays"] else [*found, lambda _: list(self.slots)]


def place_dates(current: Offering, new: Offering, occurrences: Sequence[Occurrence], dates: Sequence[SeriesDate], now: datetime) -> Placing:
    series = _Series(current, new, occurrences, dates, now)
    leaving = [date for date in dates if series.leaves(date)]
    going = {date["id"] for date in leaving}
    for date in sorted((date for date in dates if date["id"] not in going), key=series.later):
        series.stay(date)
    for way in series.ways():
        for date in leaving:
            if date["booked"] and date["id"] not in series.placed:
                series.go(date, way(date["id"]))
    return Placing(series.placed, series.stuck)
