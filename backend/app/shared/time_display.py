from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from app.core import clock
from app.shared.time_base import add_days, ambiguous_offset_text, parse, try_parse, zone_info, zoned_parts


def _date_text(at: datetime, weekday: str | None, year: str | None, month: str | None, day: str | None) -> str:
    names, months = (LONG_WEEKDAYS if weekday == "long" else SHORT_WEEKDAYS), (_LONG_MONTHS if month == "long" else SHORT_MONTHS)
    month_text = (f"{at.month:02d}" if month == "2-digit" else months[at.month - 1]) if month else ""
    day_text = (f"{at.day:02d}" if day == "2-digit" else str(at.day)) if day else ""
    year_text = str(at.year) if year else ""
    date = " ".join(part for part in (month_text, day_text) if part)
    if month_text and not day_text:
        date, year_text = " ".join(part for part in (month_text, year_text) if part), ""
    return ", ".join(part for part in (names[(at.weekday() + 1) % 7] if weekday else "", date, year_text) if part)


def _time_text(at: datetime, hour: str | None, minute: str | None, second: str | None, h23: bool) -> str:
    if not hour:
        return ""
    shown = at.hour if h23 else at.hour % 12 or 12
    parts = [f"{shown:02d}" if hour == "2-digit" or h23 else str(shown)]
    parts += [f"{at.minute:02d}"] if minute else []
    parts += [f"{at.second:02d}"] if second else []
    return ":".join(parts) + ("" if h23 else " AM" if at.hour < 12 else " PM")


@dataclass
class DateParts:
    weekday: str | None = None
    year: str | None = None
    month: str | None = None
    day: str | None = None
    hour: str | None = None
    minute: str | None = None
    second: str | None = None


def _compose(at: datetime, parts: DateParts, *, h23: bool = False) -> str:
    date = _date_text(at, parts.weekday, parts.year, parts.month, parts.day)
    time = _time_text(at, parts.hour, parts.minute, parts.second, h23)
    return (", " if parts.month or parts.day or parts.year else " ").join(part for part in (date, time) if part)


DATE_TIME = {"weekday": "short", "month": "short", "day": "numeric", "hour": "numeric", "minute": "2-digit"}


def format_date_time(instant: datetime | str, time_zone: str, options: Mapping[str, Any] | None = None) -> str:
    zoned = parse(instant).astimezone(zone_info(time_zone))
    fields = {**DATE_TIME, **(options or {})}
    parts = DateParts(*[fields.get(name) for name in ("weekday", "year", "month", "day", "hour", "minute", "second")])
    return _compose(zoned, parts, h23=fields.get("hourCycle") == "h23" or fields.get("hour12") is False)


def format_time(instant: datetime | str, time_zone: str) -> str:
    zoned = parse(instant).astimezone(zone_info(time_zone))
    return _compose(zoned, DateParts(hour="numeric", minute="2-digit"))


def format_day_heading(instant: datetime | str, time_zone: str) -> str:
    zoned = parse(instant).astimezone(zone_info(time_zone))
    return _compose(zoned, DateParts(weekday="long", month="long", day="numeric"))


def format_session_range(starts_at: datetime | str, ends_at: datetime | str, time_zone: str) -> str:
    head = format_date_time(starts_at, time_zone, {"hour": None, "minute": None})
    return head + " · " + format_time(starts_at, time_zone) + " \u2013 " + format_time(ends_at, time_zone)


def _clock_parts(zoned: datetime) -> tuple[str, str, str]:
    shown = zoned.hour % 12 or 12
    return str(shown), f"{zoned.minute:02d}", ("AM" if zoned.hour < 12 else "PM")


def _compact(hour: str, minute: str) -> str:
    return hour if minute == "00" else hour + ":" + minute


def clock_range(starts_at: datetime | str, ends_at: datetime | str, time_zone: str) -> str:
    start = try_parse(starts_at)
    end = try_parse(ends_at)
    assert start is not None and end is not None
    zone = zone_info(time_zone)
    s_hour, s_minute, s_period = _clock_parts(start.astimezone(zone))
    e_hour, e_minute, e_period = _clock_parts(end.astimezone(zone))
    if s_period == e_period:
        return f"{_compact(s_hour, s_minute)}\u2013{_compact(e_hour, e_minute)} {e_period}"
    return f"{_compact(s_hour, s_minute)} {s_period}\u2013{_compact(e_hour, e_minute)} {e_period}"


def format_occurrence(starts_at: datetime | str, ends_at: datetime | str | None, time_zone: str) -> str | None:
    if ends_at is None:
        return None
    start = try_parse(starts_at)
    end = try_parse(ends_at)
    if start is None or end is None:
        return None
    zone = zone_info(time_zone)
    start_zoned = start.astimezone(zone)
    end_zoned = end.astimezone(zone)

    def day(at: datetime) -> str:
        return _compose(at.astimezone(zone), DateParts(weekday="short", month="short", day="numeric"))

    s_hour, s_minute, s_period = _clock_parts(start_zoned)
    e_hour, e_minute, e_period = _clock_parts(end_zoned)
    start_offset = ambiguous_offset_text(start, time_zone)
    end_offset = ambiguous_offset_text(end, time_zone)

    def with_offset(hour: str, minute: str, period: str, offset: str | None) -> str:
        return _compact(hour, minute) + " " + period + ((" " + offset) if offset else "")

    if end <= start:
        return day(start) + " · " + with_offset(s_hour, s_minute, s_period, start_offset)
    same_day = zoned_parts(start, time_zone)["date"] == zoned_parts(end, time_zone)["date"]
    if not same_day:
        first = day(start) + " · " + with_offset(s_hour, s_minute, s_period, start_offset)
        second = day(end) + " · " + with_offset(e_hour, e_minute, e_period, end_offset)
        return first + " \u2013 " + second
    if start_offset or end_offset:
        return day(start) + " · " + with_offset(s_hour, s_minute, s_period, start_offset) + " \u2013 " + with_offset(e_hour, e_minute, e_period, end_offset)
    if s_period == e_period:
        return day(start) + " · " + _compact(s_hour, s_minute) + "\u2013" + _compact(e_hour, e_minute) + " " + e_period
    return day(start) + " · " + _compact(s_hour, s_minute) + " " + s_period + "\u2013" + _compact(e_hour, e_minute) + " " + e_period


def dates_list(dates: list[datetime | str], time_zone: str) -> str:
    zone = zone_info(time_zone)
    ordered = sorted((parse(d) for d in dates), key=lambda d: d.timestamp())
    parts: list[str] = []
    last = ""
    for moment in ordered:
        zoned = moment.astimezone(zone)
        current = SHORT_MONTHS[zoned.month - 1]
        parts.append(str(zoned.day) if current == last else current + " " + str(zoned.day))
        last = current
    return ", ".join(parts)


def chat_time(instant: datetime | str, time_zone: str, now: datetime | None = None) -> str:
    at = parse(instant)
    moment = now if now is not None else clock.now()
    day = zoned_parts(at, time_zone)["date"]
    current = zoned_parts(moment, time_zone)["date"]
    if day == current:
        return format_date_time(at, time_zone, {"weekday": None, "month": None, "day": None})
    if day > add_days(current, -7):
        return format_date_time(at, time_zone, {"month": None, "day": None})
    return format_date_time(at, time_zone, {"weekday": None, "hour": None, "minute": None})


SHORT_WEEKDAYS = ("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")

LONG_WEEKDAYS = ("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")

SHORT_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

_LONG_MONTHS = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")
