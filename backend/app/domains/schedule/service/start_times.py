from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one
from app.domains.schedule.repo import start_times as repo
from app.domains.schedule.repo.offerings import LIVE_BOOKING_SQL
from app.shared import time as ttime

if TYPE_CHECKING:
    from app.domains.schedule.types import Busy

DEFAULT_START_TIME = "18:00"

CLOSE_MINUTES = 22 * 60
EARLIEST_MINUTES = 7 * 60


def _clock(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def _minutes_of(time: str) -> int:
    h, m = (int(x) for x in time.split(":")[:2])
    return h * 60 + m


def _at(value: datetime | str) -> datetime:
    return value if isinstance(value, datetime) else datetime.fromisoformat(value)


def last_slot_start(o: Mapping[str, Any], time_zone: str) -> int:
    first = ttime.zoned_to_utc(str(o["startDate"]), str(o["startTime"]), time_zone)
    step = int(o["durationMinutes"]) * 60_000
    midnight = ttime.zoned_to_utc(ttime.add_days(str(o["startDate"]), 1), "00:00", time_zone)
    slots = max(1, min(int(o["slotsPerDay"]), -(-int((midnight - first).total_seconds() * 1000) // step)))
    return clock.ms(first) + (slots - 1) * step


def start_on(date: str, time_zone: str, now: datetime | None = None, busy: list[Busy] | None = None, usual: str | None = None) -> dict[str, Any] | None:
    at = now if now is not None else clock.now()
    free_list = busy if busy is not None else []
    usual_time = usual if usual is not None else DEFAULT_START_TIME
    today = str(ttime.zoned_parts(at, time_zone)["date"])
    if date < today:
        return None
    earliest = 0
    if date == today:
        in_an_hour = ttime.zoned_parts(at + timedelta(hours=1), time_zone)
        if str(in_an_hour["date"]) != today:
            return None
        earliest = -(-_minutes_of(str(in_an_hour["time"])) // 60) * 60
    same_day = [b for b in free_list if str(ttime.zoned_parts(_at(b["startsAt"]), time_zone)["date"]) == date]
    if not same_day:
        found = max(_minutes_of(usual_time[:5]), earliest)
        return {"date": date, "time": _clock(found)} if found + 60 <= CLOSE_MINUTES else None

    def _free(check: int) -> bool:
        start = ttime.zoned_to_utc(date, _clock(check), time_zone)
        end = start + timedelta(hours=1)
        return not any(_at(b["startsAt"]) < end and _at(b["endsAt"]) > start for b in same_day)

    first = min(_minutes_of(str(ttime.zoned_parts(_at(b["startsAt"]), time_zone)["time"])) for b in same_day)
    check = max(-(-first // 60) * 60, earliest)
    while check + 60 <= CLOSE_MINUTES:
        if _free(check):
            return {"date": date, "time": _clock(check)}
        check += 60
    usual_at = _minutes_of(usual_time[:5])
    if usual_at >= earliest and usual_at + 60 <= first and _free(usual_at):
        return {"date": date, "time": _clock(usual_at)}
    check = max(EARLIEST_MINUTES, earliest)
    while check + 60 <= min(first, CLOSE_MINUTES):
        if _free(check):
            return {"date": date, "time": _clock(check)}
        check += 60
    return None


def default_start(time_zone: str, now: datetime | None = None, busy: list[Busy] | None = None, usual: str | None = None) -> dict[str, Any]:
    at = now if now is not None else clock.now()
    today = str(ttime.zoned_parts(at, time_zone)["date"])
    usual_time = usual if usual is not None else DEFAULT_START_TIME
    return (
        start_on(today, time_zone, at, busy, usual)
        or start_on(ttime.add_days(today, 1), time_zone, at, busy, usual)
        or {"date": ttime.add_days(today, 1), "time": usual_time[:5]}
    )


async def usual_start(db: Db, provider_id: str) -> str:
    booked = await maybe_one(db, repo.booked_start_sql(LIVE_BOOKING_SQL), [provider_id, clock.business_now()])
    if booked:
        return booked["time"]
    row = await maybe_one(db, repo.USUAL_FALLBACK_SQL, [provider_id, clock.business_now()])
    return row["time"] if row else DEFAULT_START_TIME


async def busy_between(db: Db, provider_id: str, from_: datetime, to: datetime, *, skip_empty_virtual: bool | None = None) -> list[Busy]:
    return await db.query(repo.BUSY_SQL, [provider_id, from_, to, bool(skip_empty_virtual)])
