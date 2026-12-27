from __future__ import annotations

import hashlib
from datetime import datetime
from typing import TYPE_CHECKING

from app.core import text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.chat.service.threads import direct_thread
from app.domains.chat.service.updates import post_update
from app.domains.events.repo.events import (
    BUSIEST_SQL,
    DAY_INSERT,
    GROUP_LOAD,
    KEEP_ROWS,
    OPTION_DAYS,
    OPTION_DELETE,
    OPTION_FORMAT,
    OPTION_INSERT,
    OPTION_OPEN,
    OPTION_UPDATE,
    OPTIONS_NOT_KEPT,
    REG_BY_OPTION,
    SEAT_OPTIONS,
    TELL_GONE,
)
from app.domains.events.schemas import MAX_DAYS, EventOption, Schedule
from app.domains.events.service.links import registration_path
from app.domains.events.types import SeatLoad
from app.domains.notifications.service.outbox import enqueue
from app.shared.format import name_list
from app.shared.time import add_days, weekday_of, zoned_to_utc
from app.shared.wording import PAY_METHOD_LABELS, SERIES_MOVE_COPY

if TYPE_CHECKING:
    from app.domains.events.types import EventRow
    from app.shared.types import PayMethod


def schedule_dates(schedule: Schedule) -> list[str]:
    if schedule.end_date < schedule.start_date:
        raise fail.bad_request("The end date is before the start date.", {"reason": "schedule_invalid"})
    if schedule.end_time <= schedule.start_time:
        raise fail.bad_request("The end time must be after the start time.", {"reason": "schedule_invalid"})
    dates: list[str] = []
    day = schedule.start_date
    while day <= schedule.end_date:
        if not schedule.weekdays or weekday_of(day) in schedule.weekdays:
            dates.append(day)
        if len(dates) > MAX_DAYS:
            raise fail.bad_request(f"An event can have at most {MAX_DAYS} days.", {"reason": "schedule_invalid"})
        day = add_days(day, 1)
    if not dates:
        raise fail.bad_request("That schedule has no days. Check the dates and weekdays.", {"reason": "schedule_empty"})
    return dates


async def insert_day(db: Db, event_id: str, timezone: str, date: str, start_time: str, end_time: str) -> str:
    day_id = new_id("evd")
    await db.query(DAY_INSERT, [day_id, event_id, date, zoned_to_utc(date, start_time, timezone), zoned_to_utc(date, end_time, timezone)])
    return day_id


async def save_options(db: Db, event_id: str, options: list[EventOption]) -> None:
    days = await db.query(OPTION_DAYS, [event_id])
    by_date: dict[str, list[str]] = {}
    for day in days:
        by_date.setdefault(day["date"], []).append(day["id"])
    all_day_ids = [day["id"] for day in days]
    keep: list[str] = []
    for position, option in enumerate(options):
        if option.dates:
            day_ids = []
            for date in option.dates:
                hits = by_date.get(date)
                if not hits:
                    raise fail.bad_request(f"{date} isn’t one of its days.", {"reason": "option_invalid"})
                day_ids.extend(hits)
            day_ids = list(dict.fromkeys(day_ids))
        else:
            day_ids = all_day_ids
        division = option.division
        level = division.level if division and division.level else None
        columns = [
            division.format if division else None,
            division.gender if division else None,
            division.age_min if division else None,
            division.age_max if division else None,
            level.system if level else None,
            level.min if level else None,
            level.max if level else None,
            level.tiers if level else None,
            level.require_linked_rating if level and level.require_linked_rating is not None else False,
        ]
        if option.id:
            current = await maybe_one(db, OPTION_FORMAT, [option.id, event_id])
            if current is None:
                raise fail.not_found("Option")
            if current["format"] and current["format"] != (division.format if division else None) and await maybe_one(db, OPTION_OPEN, [option.id]):
                raise fail.conflict("Singles or doubles can’t change once people have signed up.", {"reason": "division_locked"})
            await db.query(
                OPTION_UPDATE,
                [
                    option.id,
                    event_id,
                    option.label,
                    option.price_cents,
                    option.early_price_cents,
                    option.early_until,
                    option.capacity,
                    day_ids,
                    position,
                    *columns,
                ],
            )
            keep.append(option.id)
        else:
            option_id = new_id("eop")
            await db.query(
                OPTION_INSERT,
                [
                    option_id,
                    event_id,
                    option.label,
                    option.price_cents,
                    option.early_price_cents,
                    option.early_until,
                    option.capacity,
                    day_ids,
                    position,
                    *columns,
                ],
            )
            keep.append(option_id)
    dropped = await db.query(OPTIONS_NOT_KEPT, [event_id, keep])
    for row in dropped:
        if await maybe_one(db, REG_BY_OPTION, [row["id"]]):
            raise fail.conflict("An option people already signed up for can’t be removed.", {"reason": "option_in_use"})
        await db.query(OPTION_DELETE, [row["id"]])


def top_price(options: list[EventOption]) -> int:
    return max([0, *(option.price_cents for option in options)])


def parse_instant(value: str | datetime | None) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value
    return datetime.fromisoformat(value)


async def busiest_day(db: Db, event_id: str) -> int:
    row = await maybe_one(db, BUSIEST_SQL, [event_id])
    return row["n"] if row else 0


async def seat_load(db: Db, event_id: str) -> SeatLoad:
    rows = await db.query(SEAT_OPTIONS, [event_id])
    return SeatLoad(busiest=await busiest_day(db, event_id), groups={row["id"]: row["capacity"] for row in rows})


async def check_daily(db: Db, event_id: str, capacity: int, busiest_before: int | None) -> None:
    busiest = await busiest_day(db, event_id)
    if busiest <= capacity or (busiest_before is not None and busiest <= busiest_before):
        return
    if busiest_before is None:
        raise fail.conflict(f"{busiest} people are signed up on the busiest day; capacity can’t go below that.", {"reason": "capacity_below_taken"})
    raise fail.conflict(
        f"With those days, {busiest} people would be there on the busiest day. The daily limit is {capacity}.", {"reason": "capacity_below_taken"}
    )


async def check_groups(db: Db, event_id: str, before: SeatLoad) -> None:
    rows = await db.query(GROUP_LOAD, [event_id])
    for option in rows:
        was = before.groups.get(option["id"])
        if option["taken"] <= option["capacity"] or (was is not None and option["capacity"] >= was):
            continue
        raise fail.conflict(
            f"{option['taken']} {'person is' if option['taken'] == 1 else 'people are'} in {option['label']}; its limit can’t go below that.",
            {"reason": "capacity_below_taken"},
        )


async def keep_capacities(db: Db, event_id: str, options: list[EventOption]) -> list[EventOption]:
    rows = await db.query(KEEP_ROWS, [event_id])
    current = {row["id"]: row for row in rows}
    out = []
    for option in options:
        fields = option.model_fields_set
        was = current.get(option.id) if option.id else None
        out.append(
            option.model_copy(
                update={
                    "capacity": option.capacity if "capacity" in fields else (was["capacity"] if was and was["capacity"] is not None else None),
                    "dates": option.dates if "dates" in fields else (was["dates"] if was and not was["allDays"] else None),
                }
            )
        )
    return out


async def tell_event_methods_gone(db: Db, event: EventRow, gone: list[str], methods: list[PayMethod]) -> int:
    rows = await db.query(TELL_GONE, [event["id"], gone])
    how = {"card": "by card", "venmo": "by Venmo", "zelle": "by Zelle", "cash": "in cash"}
    for row in rows:
        words = text.split_words(text.trim(row["coach"]))
        coach = words[0] if words else row["coach"]
        words = text.split_words(text.trim(row["family"]))
        family = words[0] if words else row["family"]
        gone_text = name_list([PAY_METHOD_LABELS[method] for method in gone], "or")
        how_text = name_list([how[method] for method in methods], "or")
        await enqueue(
            db,
            {
                "userId": row["userId"],
                "kind": "event.location_changed",
                "link": registration_path(row["id"]),
                "dedupeKey": f"methods:{event['id']}:{','.join(gone)}:{row['userId']}",
                "title": text.fill(SERIES_MOVE_COPY["methodGoneTitle"], title=event["title"]),
                "body": text.fill(
                    text.fill(
                        SERIES_MOVE_COPY["methodGoneBody"] if methods else SERIES_MOVE_COPY["methodGoneNone"],
                        how=how_text,
                    ).replace("{coach}", coach),
                    methods=gone_text,
                ),
            },
        )
        key = hashlib.sha1(f"{event['id']}:{','.join(sorted(gone))}:{row['userId']}".encode()).hexdigest()[:16]
        await direct_thread(db, row["providerId"], row["userId"])
        await post_update(
            db,
            {
                "kind": "pay_method_gone",
                "eventKey": f"pay_method_gone:{row['id']}:{key}",
                "actor": "coach",
                "target": {"direct": {"providerId": row["providerId"], "familyUserId": row["userId"]}},
                "params": {
                    "coach": coach,
                    "methods": gone_text,
                    "title": event["title"],
                    "coachTail": f". {family} can pay {how_text}." if methods else f". Tell {family} how to pay.",
                    "familyTail": f", so pay {how_text}." if methods else f". Ask {coach} how to pay.",
                },
                "subject": {"type": "registration", "id": row["id"]},
            },
        )
    return len(rows)
