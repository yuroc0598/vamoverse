from __future__ import annotations

import re
from typing import TYPE_CHECKING, TypedDict

from app.core import clock
from app.core.db import Db
from app.domains.chat.repo import book_draft as repo
from app.domains.chat.service.members import book_them_in
from app.domains.chat.service.threads import require_coach_thread
from app.shared.time import add_days, today_in, weekday_of, zoned_parts

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.types import BookDraft, Person

WEEKDAYS: list[tuple[re.Pattern[str], int]] = [
    (re.compile(r"\Asun(day)?\Z"), 0),
    (re.compile(r"\Amon(day)?\Z"), 1),
    (re.compile(r"\Atue(s|sday)?\Z"), 2),
    (re.compile(r"\Aweds?(nesday)?\Z"), 3),
    (re.compile(r"\Athu(r|rs|rsday)?\Z"), 4),
    (re.compile(r"\Afri(day)?\Z"), 5),
    (re.compile(r"\Asat(urday)?\Z"), 6),
]

MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]

DAY_WORD = re.compile(
    r"\b(today|tonight|tomorrow|tmrw|sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)\b",
    re.ASCII | re.IGNORECASE,
)

MONTH_DATE = re.compile(r"\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b", re.ASCII | re.IGNORECASE)

SLASH_DATE = re.compile(r"\b(\d{1,2})\/(\d{1,2})\b", re.ASCII)

TIME = re.compile(r"\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|a|p)?\b", re.ASCII | re.IGNORECASE)

LATER = re.compile(r"\b(tonight|evening|after school|afternoon)\b", re.ASCII | re.IGNORECASE)

EARLY = re.compile(r"\bmorning\b", re.ASCII | re.IGNORECASE)

GAP = re.compile(r"\A[\s,]*((morning|afternoon|evening|night|tonight|after school)[\s,]*)?\Z", re.ASCII | re.IGNORECASE)

AT_LEAD = re.compile(r"at\s", re.IGNORECASE)


def _next_date(today: str, month: int, day: int) -> str:
    year = int(today.split("-")[0])

    def pick(value: int) -> str:
        return f"{value}-{month:02d}-{day:02d}"

    return pick(year) if pick(year) >= today else pick(year + 1)


class FoundDay(TypedDict):
    date: str
    end: int


def _find_day(text: str, today: str) -> FoundDay | None:
    found = MONTH_DATE.search(text)
    if found:
        return {"date": _next_date(today, MONTHS.index(found.group(1).lower()) + 1, int(found.group(2))), "end": found.end()}
    slash = SLASH_DATE.search(text)
    if slash and int(slash.group(1)) <= 12 and int(slash.group(2)) <= 31:
        return {"date": _next_date(today, int(slash.group(1)), int(slash.group(2))), "end": slash.end()}
    word = DAY_WORD.search(text)
    if not word:
        return None
    name = word.group(1).lower()
    end = word.end()
    if name in ("today", "tonight"):
        return {"date": today, "end": end}
    if name in ("tomorrow", "tmrw"):
        return {"date": add_days(today, 1), "end": end}
    target = next(code for pattern, code in WEEKDAYS if pattern.search(name))
    ahead = (target - weekday_of(today) + 7) % 7 or 7
    return {"date": add_days(today, ahead), "end": end}


def _find_time(text: str, start: int) -> str | None:
    for found in TIME.finditer(text):
        whole, hour_text, minute, ampm = found.group(0), found.group(1), found.group(2), found.group(3)
        hour = int(hour_text)
        after_at = AT_LEAD.match(whole) is not None
        near_day = found.start() >= start and GAP.search(text[start : found.start()]) is not None
        if hour < 1 or hour > 12 or (not after_at and not near_day):
            continue
        if minute is not None and int(minute) > 59:
            continue
        if ampm:
            evening = ampm.lower().startswith("p")
        elif LATER.search(text):
            evening = True
        elif EARLY.search(text):
            evening = False
        else:
            evening = hour <= 6 or hour == 12
        hour24 = (hour % 12) + 12 if evening else hour % 12
        return f"{hour24:02d}:{minute if minute is not None else '00'}"
    return None


class ParsedDayTime(TypedDict):
    date: str
    startTime: str | None


def parse_day_time(text: str, today: str) -> ParsedDayTime | None:
    day = _find_day(text, today)
    if day is None:
        return None
    return {"date": day["date"], "startTime": _find_time(text, day["end"])}


async def book_draft(db: Db, actor: Actor, thread_id: str) -> BookDraft:
    convo = await require_coach_thread(db, actor, thread_id)
    timezone = await repo.provider_timezone(db, convo["providerId"])
    booked = await book_them_in(db, convo)
    players: list[Person] = booked["players"] if booked is not None else []
    recent = await db.query(repo.RECENT_TEXTS, [thread_id])
    for message in recent:
        found = parse_day_time(message["body"], str(zoned_parts(message["createdAt"], timezone)["date"]))
        if found is not None and found["date"] >= today_in(timezone, clock.business_now()):
            return {"players": players, "date": found["date"], "startTime": found["startTime"]}
    return {"players": players, "date": None, "startTime": None}
