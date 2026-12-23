from datetime import datetime

from app.core import clock
from app.core.clock import business_now
from app.core.db import Db
from app.domains.bookings.service.links import booking_path
from app.domains.notifications.repo import reminders as repo
from app.domains.notifications.service.outbox import enqueue
from app.shared.time import add_days, format_date_time, zoned_parts


def _as_datetime(value: datetime | str) -> datetime:
    if isinstance(value, datetime):
        return value
    text = str(value)
    return datetime.fromisoformat(text.replace("Z", "+00:00") if text.endswith("Z") else text)


def starts_day_word(starts_at: datetime | str, time_zone: str, now: datetime | None = None) -> str:
    at = business_now() if now is None else now
    day = zoned_parts(_as_datetime(starts_at), time_zone)["date"]
    today = zoned_parts(at, time_zone)["date"]
    assert isinstance(day, str) and isinstance(today, str)
    if day == today:
        return "Today"
    if day == add_days(today, 1):
        return "Tomorrow"
    return format_date_time(starts_at, time_zone, {"hour": None, "minute": None})


async def enqueue_reminders(db: Db) -> int:
    rows = await db.query(repo.UPCOMING, [business_now()])
    for r in rows:
        two_hour = r["hoursAway"] <= 2
        start_iso = clock.iso(r["startsAt"] if isinstance(r["startsAt"], datetime) else _as_datetime(r["startsAt"]))
        when = format_date_time(r["startsAt"], r["timezone"])
        where = r["location"]
        await enqueue(
            db,
            {
                "userId": r["userId"],
                "kind": "reminder.2h" if two_hour else "reminder.24h",
                "title": f"{'Soon' if two_hour else starts_day_word(r['startsAt'], r['timezone'])}: {r['title']}",
                "body": f"{r['playerName']} · {when} at {where}." if where else f"{r['playerName']} · {when}.",
                "link": booking_path(r["bookingId"]),
                "dedupeKey": f"{'reminder2h' if two_hour else 'reminder24h'}:{r['bookingId']}:{start_iso}",
            },
        )
    return len(rows)
