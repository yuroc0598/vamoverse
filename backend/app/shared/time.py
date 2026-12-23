from __future__ import annotations

import math
import re
from datetime import UTC, datetime

from app.core import clock
from app.shared.time_base import add_days, ambiguous_offset_text, gmt_offset_text, offset_ms, utc_date, utc_ms, zone_info, zoned_parts
from app.shared.time_display import chat_time, dates_list, format_date_time, format_day_heading, format_occurrence, format_session_range, format_time
from app.shared.wording import DEFAULT_TIME_ZONE, TIMEZONE_GENERIC_NAMES


def is_valid_time_zone(time_zone: str) -> bool:
    try:
        zone_info(time_zone)
        return True
    except ValueError:
        return False


def zoned_to_utc(date: str, time: str, time_zone: str) -> datetime:
    year, month, day = (int(v) for v in date.split("-"))
    hour, minute = (int(v) for v in time.split(":"))
    wall = utc_ms(year, month - 1, day, hour, minute)
    first = wall - offset_ms(datetime.fromtimestamp(wall / 1000, UTC), time_zone)
    moment = wall - offset_ms(datetime.fromtimestamp(first / 1000, UTC), time_zone)
    return datetime.fromtimestamp(moment / 1000, UTC)


def range_bounds(from_: str, to: str, time_zone: str) -> tuple[datetime, datetime]:
    if "T" in from_ or "T" in to:
        return clock.to_ms(datetime.fromisoformat(from_)), clock.to_ms(datetime.fromisoformat(to))
    return clock.to_ms(zoned_to_utc(from_, "00:00", time_zone)), clock.to_ms(zoned_to_utc(add_days(to, 1), "00:00", time_zone))


def later_date(date: str | None, earliest: str) -> str | None:
    if date is None or not isinstance(date, str):
        return None
    match = re.match(r"^(\d{4})-(\d{2})-(\d{2})$", date)
    if not match:
        return None
    month, day = int(match.group(2)), int(match.group(3))
    if month < 1 or month > 12 or day < 1 or day > 31:
        return None
    return date if date > earliest else None


def weekday_of(date: str) -> int:
    year, month, day = (int(v) for v in date.split("-"))
    return (utc_date(year, month - 1, day).weekday() + 1) % 7


def now_minutes_in(time_zone: str, now: datetime | None = None) -> int:
    at = now if now is not None else clock.now()
    hour, minute = zoned_parts(at, time_zone)["time"].split(":")
    return int(hour) * 60 + int(minute)


def today_in(time_zone: str, now: datetime | None = None) -> str:
    at = now if now is not None else clock.now()
    return zoned_parts(at, time_zone)["date"]


def days_from_today(days: int, time_zone: str = DEFAULT_TIME_ZONE, now: datetime | None = None) -> str:
    return add_days(today_in(time_zone, now), days)


def add_minutes_to_time(time: str, minutes: int) -> str:
    hour, minute = (int(v) for v in time.split(":"))
    total = hour * 60 + minute + minutes
    whole = math.floor(total / 60)
    rest = total - math.trunc(total / 60) * 60
    return str(whole).rjust(2, "0") + ":" + str(rest).rjust(2, "0")


def time_zone_text(time_zone: str) -> str:
    return _generic_name(time_zone, True)


def long_generic_name(time_zone: str) -> str:
    return _generic_name(time_zone, False)


def _generic_name(time_zone: str, lower: bool) -> str:
    hit = TIMEZONE_GENERIC_NAMES.get(time_zone)
    if hit is None:
        lowered = time_zone.lower()
        for key, value in TIMEZONE_GENERIC_NAMES.items():
            if key.lower() == lowered:
                hit = value
                break
    if hit is None:
        zone_info(time_zone)
        hit = time_zone
    name = hit
    if not lower:
        return name
    if name.endswith(" Standard Time"):
        return name[: -len(" Standard Time")] + " time"
    if name.endswith(" Time"):
        return name[: -len(" Time")] + " time"
    return name


def default_camp_week(today: str) -> dict[str, str]:
    start = add_days(today, 14)
    start = add_days(start, (8 - weekday_of(start)) % 7)
    for _ in range(10):
        end = add_days(start, 4)
        years = [int(start[:4]), int(end[:4])]
        holidays = [f"{y}-01-01" for y in years] + [f"{y}-07-04" for y in years] + [f"{y}-12-25" for y in years]
        thanksgiving = [_thanksgiving(y) for y in years]
        if not any(h >= start and h <= end for h in holidays + thanksgiving):
            return {"startDate": start, "endDate": end}
        start = add_days(start, 7)
    return {"startDate": start, "endDate": add_days(start, 4)}


def _thanksgiving(year: int) -> str:
    first = utc_date(year, 10, 1).weekday()
    first_sunday = (first + 1) % 7
    day = 1 + ((4 - first_sunday + 7) % 7) + 21
    return f"{year}-11-{day:02d}"


__all__ = [
    "add_days",
    "add_minutes_to_time",
    "ambiguous_offset_text",
    "chat_time",
    "dates_list",
    "days_from_today",
    "default_camp_week",
    "format_date_time",
    "format_day_heading",
    "format_occurrence",
    "format_session_range",
    "format_time",
    "gmt_offset_text",
    "is_valid_time_zone",
    "later_date",
    "now_minutes_in",
    "range_bounds",
    "time_zone_text",
    "today_in",
    "weekday_of",
    "zoned_parts",
    "zoned_to_utc",
]
