from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from app.core.db import Db, tx
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.accounts.service.setup_state import maybe_close_provider_setup
from app.domains.availability.service.plan import diff_hours
from app.domains.coaches.repo import hours as repo
from app.domains.coaches.service.profile import provider_time_zone
from app.shared.time import add_days, zoned_parts, zoned_to_utc
from app.shared.wording import HOURS_COPY

if TYPE_CHECKING:
    from app.domains.availability.types import HoursDiff, StoredHour
    from app.domains.coaches.schemas import NewTimeOff, SetHours
    from app.domains.coaches.types import BlockOccurrence, HoursState, TimeOff


async def get_hours(db: Db, provider_id: str) -> HoursState:
    return {
        "timezone": await provider_time_zone(db, provider_id),
        "gapMinutes": await repo.gap_of(db, provider_id),
        "hours": await repo.list_hours(db, provider_id),
    }


async def set_hours(db: Db, provider_id: str, data: SetHours) -> HoursState:
    blocks = sorted(data.hours, key=lambda b: (b.weekday, b.start_time))
    for i, b in enumerate(blocks):
        if b.end_time <= b.start_time:
            raise fail.bad_request(HOURS_COPY["endAfterStart"], {"reason": "hours_invalid", "field": f"hours.{i}.endTime"})
        prev = blocks[i - 1] if i > 0 else None
        if prev is not None and prev.weekday == b.weekday and prev.end_time > b.start_time:
            raise fail.bad_request(HOURS_COPY["overlap"], {"reason": "hours_overlap", "field": f"hours.{i}.startTime"})
    courts = list(dict.fromkeys(b.court_id for b in blocks if b.court_id))
    if courts and await repo.courts_exist(db, provider_id, courts) != len(courts):
        raise fail.not_found("Court")
    async with tx() as t:
        await repo.lock_provider(t, provider_id)
        stored: list[StoredHour] = await repo.stored_hours(t, provider_id)
        counts = await repo.skip_counts(t, provider_id)
        diff: HoursDiff = diff_hours(
            stored,
            [{"weekday": b.weekday, "startTime": b.start_time, "endTime": b.end_time, "courtId": b.court_id} for b in blocks],
            counts,
        )
        if diff["blocked"] is True:
            raise fail.conflict(HOURS_COPY["exceptionsAttached"], {"reason": "availability_exceptions_attached", "rules": diff["refusals"]})
        for r in diff["remove"]:
            await repo.delete_hour(t, provider_id, r["weekday"], r["startTime"])
        for r in diff["update"]:
            await repo.update_hour(t, provider_id, r["weekday"], r["startTime"], r["endTime"], r["court"]["courtId"], r["court"]["explicit"])
        for r in diff["insert"]:
            await repo.insert_hour(t, provider_id, r["weekday"], r["startTime"], r["endTime"], r["court"]["courtId"], r["court"]["explicit"], new_id("avr"))
        gap_changed = False
        if data.gap_minutes is not None:
            gap_changed = await repo.gap_of(t, provider_id) != data.gap_minutes
            if gap_changed:
                await repo.set_gap(t, provider_id, data.gap_minutes)
        if gap_changed or diff["remove"] or diff["update"] or diff["insert"]:
            await repo.bump_revision(t, provider_id)
    await maybe_close_provider_setup(db, provider_id)
    return await get_hours(db, provider_id)


async def add_time_off(db: Db, provider_id: str, data: NewTimeOff) -> TimeOff:
    if data.end_time <= data.start_time:
        raise fail.bad_request(HOURS_COPY["endAfterStart"], {"reason": "time_off_invalid", "field": "endTime"})
    if data.until is not None and (not data.weekly or data.until < data.date):
        raise fail.bad_request(HOURS_COPY["untilAfterStart"], {"reason": "time_off_invalid", "field": "until"})
    zone = await provider_time_zone(db, provider_id)
    block_id = new_id("blk")
    async with tx() as t:
        await repo.lock_provider(t, provider_id)
        await repo.insert_time_off(
            t,
            block_id,
            provider_id,
            zoned_to_utc(data.date, data.start_time, zone),
            zoned_to_utc(data.date, data.end_time, zone),
            bool(data.weekly),
            data.until if data.weekly else None,
            data.note,
        )
    found = await repo.find_time_off(db, provider_id, block_id)
    assert found is not None
    return found


async def remove_time_off(provider_id: str, block_id: str) -> None:
    async with tx() as t:
        await repo.lock_provider(t, provider_id)
        if not await repo.delete_time_off(t, provider_id, block_id):
            raise fail.not_found("Block")


async def list_time_off(db: Db, provider_id: str) -> list[TimeOff]:
    return await repo.list_time_off(db, provider_id)


async def blocks_between(db: Db, provider_id: str, from_: datetime, to: datetime, zone: str) -> list[BlockOccurrence]:
    rows = await repo.overlapping_time_off(db, provider_id, from_, to)
    out: list[BlockOccurrence] = []
    for r in rows:
        if not r["weekly"]:
            out.append({"id": r["id"], "startsAt": r["startsAt"], "endsAt": r["endsAt"], "note": r["note"], "weekly": False})
            continue
        first = zoned_parts(r["startsAt"], zone)
        minutes = (r["endsAt"] - r["startsAt"]).total_seconds() / 60
        last_date = zoned_parts(to, zone)["date"]
        current = first["date"]
        while current <= last_date and (not r["until"] or current <= r["until"]):
            starts_at = zoned_to_utc(current, first["time"], zone)
            ends_at = starts_at + timedelta(minutes=minutes)
            if ends_at > from_ and starts_at < to:
                out.append({"id": r["id"], "startsAt": starts_at, "endsAt": ends_at, "note": r["note"], "weekly": True})
            current = add_days(current, 7)
    return sorted(out, key=lambda b: (b["startsAt"],))
