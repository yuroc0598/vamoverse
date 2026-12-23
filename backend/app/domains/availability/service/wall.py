from calendar import timegm
from datetime import datetime

from app.core import clock
from app.shared.time import add_days, zoned_parts
from app.shared.time_base import ZonedParts

MINUTE = 60_000
WINDOW = 36 * 3_600_000


def _offset_at(instant_ms: float, zone: str) -> int:
    parts: ZonedParts = zoned_parts(clock.from_ms(instant_ms), zone)
    return int(parts["utcMsOfWallClock"] - instant_ms)


def wall_to_instant(date: str, time: str, zone: str) -> datetime:
    y, m, d = (int(part) for part in date.split("-"))
    hh, mm = (int(part) for part in time.split(":"))
    wall = timegm((y, m, d, hh, mm, 0)) * 1000
    before = _offset_at(wall - WINDOW, zone)
    after = _offset_at(wall + WINDOW, zone)
    via_before = wall - before
    if before == after:
        return clock.from_ms(via_before)
    via_after = wall - after
    before_fits = _offset_at(via_before, zone) == before
    after_fits = _offset_at(via_after, zone) == after
    if before_fits and after_fits:
        return clock.from_ms(min(via_before, via_after))
    if before_fits:
        return clock.from_ms(via_before)
    if after_fits:
        return clock.from_ms(via_after)
    lo = min(via_before, via_after)
    hi = max(via_before, via_after)
    while hi - lo > MINUTE:
        mid = lo + (hi - lo) // (2 * MINUTE) * MINUTE
        if _offset_at(mid, zone) == after:
            hi = mid
        else:
            lo = mid
    return clock.from_ms(hi)


def day_bounds(date: str, zone: str) -> dict[str, datetime]:
    return {"startsAt": wall_to_instant(date, "00:00", zone), "endsAt": wall_to_instant(add_days(date, 1), "00:00", zone)}


def ambiguous_offset(instant_ms: float, zone: str) -> str | None:
    wall = instant_ms + _offset_at(instant_ms, zone)
    before = _offset_at(wall - WINDOW, zone)
    after = _offset_at(wall + WINDOW, zone)
    if before == after:
        return None
    both_fit = _offset_at(wall - before, zone) == before and _offset_at(wall - after, zone) == after
    if not both_fit:
        return None
    offset = _offset_at(instant_ms, zone)
    sign = "-" if offset < 0 else "+"
    total = abs(offset) // MINUTE
    return f"{sign}{total // 60:02d}:{total % 60:02d}"
