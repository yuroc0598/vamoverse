from datetime import datetime

from app.core import clock
from app.core.db import Db
from app.domains.chat.repo import subtitles as repo
from app.domains.chat.types import EventDates, GroupPresentation
from app.shared import time_display
from app.shared.events_format import event_date_range, event_days_label
from app.shared.wording import MESSAGE_COPY, WEEKDAY_LABELS


def _num(value: str) -> float:
    try:
        return float(value)
    except ValueError:
        return float("nan")


def _count(forms: str, n: int) -> str:
    one, many = forms.split("|")
    return (one if n == 1 else many).replace("{n}", str(n), 1)


def _clock(time: str) -> str:
    parts = time.split(":")
    h = _num(parts[0]) if len(parts) > 0 else float("nan")
    m = _num(parts[1]) if len(parts) > 1 else float("nan")
    rem = h % 12
    hour: int = 12 if rem != rem or rem == 0 else int(rem)
    minute = f":{str(int(m)).zfill(2)}" if m and m == m else ""
    suffix = "AM" if h < 12 else "PM"
    return f"{hour}{minute} {suffix}"


def _session_clock(starts_at: datetime, time_zone: str) -> str:
    return time_display.format_time(starts_at, time_zone).replace(":00 ", " ")


def weekly_text(weekdays: list[int], start_time: str) -> str:
    return f"{'/'.join(WEEKDAY_LABELS[d] for d in weekdays)} {_clock(start_time)}"


async def group_thread_presentation(db: Db, thread_ids: list[str]) -> GroupPresentation:
    subtitles: dict[str, str] = {}
    event_dates: dict[str, EventDates] = {}
    if not thread_ids:
        return {"subtitles": subtitles, "eventDates": event_dates}
    rows = await db.query(
        repo.GROUP_PRESENTATION,
        [thread_ids, clock.business_now()],
    )
    for r in rows:
        who = _count(MESSAGE_COPY["kids"] if r["juniors"] else MESSAGE_COPY["players"], r["people"])
        if r["kind"] == "event" and r["startDate"] and r["endDate"]:
            event_dates[r["id"]] = {"startDate": r["startDate"], "endDate": r["endDate"]}
            subtitles[r["id"]] = event_days_label(r["dates"]) if r["dates"] else event_date_range(r["startDate"], r["endDate"])
        elif r["kind"] == "offering" and r["sessionId"] and r["sessionAt"] and r["timezone"]:
            subtitles[r["id"]] = f"{_session_clock(r['sessionAt'], r['timezone'])} · {who}"
        elif r["kind"] == "offering" and r["weekdays"] and r["startTime"]:
            subtitles[r["id"]] = f"{weekly_text(r['weekdays'], r['startTime'])} · {who}"
        elif r["kind"] == "offering" and r["firstAt"] and r["timezone"]:
            subtitles[r["id"]] = time_display.format_date_time(r["firstAt"], r["timezone"], {"hour": None, "minute": None}).replace(",", "", 1)
        else:
            subtitles[r["id"]] = who
    return {"subtitles": subtitles, "eventDates": event_dates}


async def group_subtitles(db: Db, thread_ids: list[str]) -> dict[str, str]:
    return (await group_thread_presentation(db, thread_ids))["subtitles"]
