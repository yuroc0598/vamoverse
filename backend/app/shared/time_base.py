from __future__ import annotations

import calendar as _calendar
import math
from datetime import UTC, datetime, timedelta
from typing import TypedDict
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError, available_timezones

_ALIASES = {
    "pst": "America/Los_Angeles",
    "us/pacific-new": "America/Los_Angeles",
    "pst8pdt": "America/Los_Angeles",
    "est5edt": "America/New_York",
    "cst6cdt": "America/Chicago",
    "mst7mdt": "America/Denver",
    "cst": "America/Chicago",
    "ast": "America/Anchorage",
    "nst": "Pacific/Auckland",
    "sst": "Pacific/Guadalcanal",
    "bst": "Asia/Dhaka",
    "est": "Etc/GMT+5",
    "mst": "Etc/GMT+7",
    "hst": "Etc/GMT+10",
    "jst": "Asia/Tokyo",
    "ist": "Asia/Kolkata",
}

_LOWER_ZONES: dict[str, str] | None = None

_REJECTED = frozenset(["factory", "localtime", "posixrules", "etc/unknown"])

_REJECTED_PREFIXES = ("posix/", "right/")


def zone_info(time_zone: str) -> ZoneInfo:
    lowered = time_zone.lower()
    if lowered in _REJECTED or lowered.startswith(_REJECTED_PREFIXES):
        raise ValueError("Unknown time zone: " + time_zone)
    try:
        return ZoneInfo(time_zone)
    except (ZoneInfoNotFoundError, ValueError, KeyError):
        pass
    global _LOWER_ZONES
    if _LOWER_ZONES is None:
        _LOWER_ZONES = {z.lower(): z for z in available_timezones()}
    assert _LOWER_ZONES is not None
    hit = _LOWER_ZONES.get(time_zone.lower())
    if hit is not None:
        return ZoneInfo(hit)
    alias = _ALIASES.get(time_zone.lower())
    if alias is not None:
        return ZoneInfo(alias)
    raise ValueError("Unknown time zone: " + time_zone)


def parse(instant: datetime | str) -> datetime:
    if isinstance(instant, datetime):
        parsed = instant
    else:
        try:
            parsed = datetime.fromisoformat(instant)
        except ValueError:
            raise ValueError("Invalid date: " + instant) from None
        if parsed.year < 1 or parsed.year > 9999:
            raise ValueError("Invalid date: " + instant)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.replace(microsecond=(parsed.microsecond // 1000) * 1000)


def try_parse(instant: datetime | str) -> datetime | None:
    try:
        return parse(instant)
    except ValueError:
        return None


def utc_ms(year: int, month0: int, day: int, hour: int = 0, minute: int = 0, second: int = 0) -> int:
    total_months = year * 12 + month0
    norm_year, norm_month0 = divmod(total_months, 12)
    base = datetime(norm_year, norm_month0 + 1, 1, tzinfo=UTC)
    moment = base + timedelta(days=day - 1, hours=hour, minutes=minute, seconds=second)
    return _calendar.timegm(moment.timetuple()) * 1000


def utc_date(year: int, month0: int, day: int) -> datetime:
    return datetime.fromtimestamp(utc_ms(year, month0, day) // 1000, UTC)


def _zoned(instant: datetime | str, time_zone: str) -> datetime:
    return parse(instant).astimezone(zone_info(time_zone))


class ZonedParts(TypedDict):
    date: str
    time: str
    weekday: int
    utcMsOfWallClock: int


def zoned_parts(instant: datetime | str, time_zone: str) -> ZonedParts:
    zoned = _zoned(instant, time_zone)
    return {
        "date": f"{zoned.year:04d}-{zoned.month:02d}-{zoned.day:02d}",
        "time": f"{zoned.hour:02d}:{zoned.minute:02d}",
        "weekday": (zoned.weekday() + 1) % 7,
        "utcMsOfWallClock": _calendar.timegm((zoned.year, zoned.month, zoned.day, zoned.hour, zoned.minute, zoned.second)) * 1000,
    }


def offset_ms(instant: datetime, time_zone: str) -> int:
    parts = zoned_parts(instant, time_zone)
    wall = int(parts["utcMsOfWallClock"])
    epoch_ms = int(instant.timestamp() * 1000)
    return wall - math.floor(epoch_ms / 1000) * 1000


def ambiguous_offset_text(instant: datetime | str, time_zone: str) -> str | None:
    at = parse(instant)
    wall = zoned_parts(at, time_zone)
    epoch_ms = int(at.timestamp() * 1000)
    for shift in (-3600, -1800, 1800, 3600):
        other = zoned_parts(datetime.fromtimestamp((epoch_ms + shift * 1000) / 1000, UTC), time_zone)
        if other["date"] == wall["date"] and other["time"] == wall["time"]:
            return gmt_offset_text(offset_ms(at, time_zone) // 1000)
    return None


def add_days(date: str, days: int) -> str:
    year, month, day = (int(v) for v in date.split("-"))
    return utc_date(year, month - 1, day + days).date().isoformat()


_MINUS = "\u2212"


def gmt_offset_text(seconds: int) -> str:
    if seconds == 0:
        return "GMT"
    total = abs(seconds)
    minutes = (total % 3600) // 60
    tail = ":" + str(minutes).rjust(2, "0") if minutes else ""
    return "GMT" + (_MINUS if seconds < 0 else "+") + str(total // 3600) + tail
