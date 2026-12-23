from __future__ import annotations

import re
from datetime import UTC, datetime

from app.core import numbers
from app.core.clock import from_ms, ms
from app.core.db import Db
from app.domains.notifications.repo import preferences as repo
from app.domains.notifications.types import NotificationPreferences, PreferenceChange
from app.shared.time import add_days, zoned_parts

DEFAULT_PREFERENCES: NotificationPreferences = {
    "messages": True,
    "groupUpdates": True,
    "bookings": True,
    "payments": True,
    "invites": True,
    "reminder24h": True,
    "reminder2h": True,
    "quietHours": False,
    "quietFrom": "22:00",
    "quietTo": "07:00",
}

INVITE_KINDS = frozenset(["booking.invited", "booking.requested", "invite.event", "invite.offering", "invite.connect", "event.host_invited"])

BOOKING_KINDS = re.compile(r"^(booking|session|waitlist|event|draw|match)\.")

COLUMN_OF = {
    "messages": "messages",
    "groupUpdates": "group_updates",
    "bookings": "bookings",
    "payments": "payments",
    "invites": "invites",
    "reminder24h": "reminder_24h",
    "reminder2h": "reminder_2h",
    "quietHours": "quiet_hours",
    "quietFrom": "quiet_from",
    "quietTo": "quiet_to",
}

SECOND = 1000
HOUR = 3_600_000


def kind_preference(kind: str) -> str | None:
    if kind == "payment.disputed":
        return None
    if kind == "reminder.24h":
        return "reminder24h"
    if kind == "reminder.2h":
        return "reminder2h"
    if kind in INVITE_KINDS or kind.startswith("connection."):
        return "invites"
    if kind.startswith("message."):
        return "messages"
    if kind.startswith("group."):
        return "groupUpdates"
    if kind.startswith("payment.") or kind == "package.purchased":
        return "payments"
    if BOOKING_KINDS.match(kind):
        return "bookings"
    return None


def kind_enabled(preferences: NotificationPreferences, kind: str) -> bool:
    key = kind_preference(kind)
    return True if key is None else bool(preferences[key])


def _minutes_of(time: str) -> int:
    hours, _, minutes = time.partition(":")
    return int(hours) * 60 + int(minutes)


def clock(time: str) -> str:
    return time[:5]


def _parts(instant: datetime, time_zone: str) -> tuple[str, str, int]:
    parts = zoned_parts(instant, time_zone)
    date, time, wall = parts["date"], parts["time"], parts["utcMsOfWallClock"]
    assert isinstance(date, str) and isinstance(time, str) and isinstance(wall, int)
    return date, time, wall


def _offset_seconds(instant: int, time_zone: str) -> int:
    wall = _parts(from_ms(instant), time_zone)[2]
    return numbers.round_half_up((wall - (instant // SECOND) * SECOND) / SECOND)


def _is_local(instant: int, time_zone: str, date: str, time: str) -> bool:
    got_date, got_time, _ = _parts(from_ms(instant), time_zone)
    return got_date == date and got_time == time


def first_local_instant(date: str, time: str, time_zone: str) -> int:
    year, month, day = (int(v) for v in date.split("-"))
    hours, minutes = (int(v) for v in time.split(":"))
    wall = int(datetime(year, month, day, hours, minutes, tzinfo=UTC).timestamp() * 1000)
    before = wall - 30 * HOUR
    after = wall + 30 * HOUR
    offsets = {_offset_seconds(before, time_zone), _offset_seconds(after, time_zone)}
    valid = [instant for offset in offsets if _is_local(instant := wall - offset * SECOND, time_zone, date, time)]
    if valid:
        return min(valid)
    gap_offset = _offset_seconds(after, time_zone)
    low = before // SECOND
    high = after // SECOND
    while high - low > 1:
        middle = (low + high) // 2
        if _offset_seconds(middle * SECOND, time_zone) == gap_offset:
            high = middle
        else:
            low = middle
    return high * SECOND


def quiet_until(now: datetime, time_zone: str, preferences: NotificationPreferences) -> datetime | None:
    if not preferences.get("quietHours"):
        return None
    fro = _minutes_of(preferences["quietFrom"])
    to = _minutes_of(preferences["quietTo"])
    if fro == to:
        return None
    at = ms(now)
    today = _parts(now, time_zone)[0]
    for start in (add_days(today, -1), today):
        opens = first_local_instant(start, clock(preferences["quietFrom"]), time_zone)
        closes = first_local_instant(start if fro < to else add_days(start, 1), clock(preferences["quietTo"]), time_zone)
        if closes > opens and opens <= at < closes:
            return from_ms(closes)
    return None


async def read_preferences(db: Db, user_id: str) -> NotificationPreferences:
    row = (await read_preferences_for(db, [user_id])).get(user_id) or DEFAULT_PREFERENCES
    return {
        "messages": row["messages"],
        "groupUpdates": row["groupUpdates"],
        "bookings": row["bookings"],
        "payments": row["payments"],
        "invites": row["invites"],
        "reminder24h": row["reminder24h"],
        "reminder2h": row["reminder2h"],
        "quietHours": row["quietHours"],
        "quietFrom": row["quietFrom"],
        "quietTo": row["quietTo"],
    }


async def read_preferences_for(db: Db, user_ids: list[str]) -> dict[str, NotificationPreferences]:
    out: dict[str, NotificationPreferences] = {}
    if not user_ids:
        return out
    for row in await db.query(repo.READ, [user_ids]):
        user_id = row.pop("userId")
        out[user_id] = row
    return out


async def write_preferences(db: Db, user_id: str, change: PreferenceChange) -> NotificationPreferences:
    entries = [(key, change[key]) for key in COLUMN_OF if change.get(key) is not None]
    if entries:
        columns = [COLUMN_OF[key] for key, _ in entries]
        await db.query(repo.write_sql(columns), [user_id, *(value for _, value in entries)])
    return await read_preferences(db, user_id)
