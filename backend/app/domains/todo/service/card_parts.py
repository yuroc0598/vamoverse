import re
from datetime import date, datetime
from typing import Any, Literal
from zoneinfo import ZoneInfo

from app.core.db import Db
from app.core.text import fill
from app.domains.calendar.types import Action, ActionConfirm, TodoPerson
from app.domains.payments.types import ToPayItem
from app.domains.schedule.service.series_notice import days_text, lessons_noun
from app.domains.todo.repo import todo_list as repo
from app.domains.todo.types import PayerArt, TodoBooking
from app.shared import time as time_
from app.shared.action_request import ADDRESSES, ActionRequest, action_request
from app.shared.names import first_name
from app.shared.wording import KIND_LABELS, TODO_LIST_COPY

T = TODO_LIST_COPY
WEEKDAY = ("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")
WEEKDAY_LONG = ("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")
_MONTH = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
_WS = r"[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]"


_PAY_TOKEN = re.compile(r"\{(coach|fee|amount|what|date)\}")


def fill_pay(template: str, values: dict[str, str]) -> str:
    return _PAY_TOKEN.sub(lambda m: values[m.group(1)] if m.group(1) in values else m.group(0), template)


def who_name(self: bool, name: str) -> str:
    return T["you"] if self else first_name(name)


def _request(command: str | None, data: dict[str, Any]) -> ActionRequest | None:
    if command is None or command not in ADDRESSES:
        return None
    try:
        return action_request(command, data)
    except KeyError:
        return None


def run(
    key: str,
    label: str,
    command: str,
    data: dict[str, str | bool | None],
    style: Literal["primary", "secondary"] = "primary",
    confirm: ActionConfirm | None = None,
) -> Action:
    out: Action = {
        "key": key,
        "label": label,
        "style": style,
        "command": command,
        "input": data,
        "request": _request(command, data),
        "path": None,
        "confirm": confirm,
    }
    return out


def open_(key: str, label: str, path: str, style: Literal["primary", "secondary"] = "primary") -> Action:
    out: Action = {"key": key, "label": label, "style": style, "command": None, "input": None, "request": None, "path": path, "confirm": None}
    return out


def when(at: datetime, tz: str) -> str:
    return time_.format_date_time(at, tz)


def short_time(at: datetime, tz: str) -> str:
    return time_.format_time(at, tz).replace(" ", " ").replace(":00 ", " ")


def person(name: str | None, photo_url: str | None) -> TodoPerson | None:
    if not name:
        return None
    return {"name": first_name(name), "photoUrl": photo_url if photo_url is not None else None}


def series_invite_text(series: list[TodoBooking], coach: str, who: str) -> str:
    timezone = series[0]["timezone"]
    kind = series[0]["kind"]
    every_weeks = series[0]["everyWeeks"]
    weekdays = sorted({s["startsAt"].astimezone(ZoneInfo(timezone)).isoweekday() % 7 for s in series})
    every = every_weeks if every_weeks is not None else 1
    lessons = fill(T["everyWeeks"], n=str(every_weeks)) if every > 1 else T["weekly"]
    return fill(
        T["invitedSeries"],
        coach=coach,
        who=who,
        lessons=fill(lessons, lessons=lessons_noun(kind)),
        days=days_text(weekdays, True),
        date=time_.format_date_time(series[0]["startsAt"], timezone, {"weekday": None, "hour": None, "minute": None}),
    )


def pay_what(item: ToPayItem, solo_kid: str | None, generic: bool) -> str:
    title = f"{item['title'][:1].lower()}{item['title'][1:]}" if generic else item["title"]
    if not solo_kid:
        if item["whose"]:
            return f"{title} ({item['whose']})"
        return f"a {title}" if generic and title == "private lesson" else title
    kid = first_name(solo_kid)
    owns = re.compile(f"^{re.escape(kid)}[’']s\\s", re.IGNORECASE)
    return title if owns.search(title) else f"{fill(T['kids'], kid=kid)} {title}"


def civil_day(day: str) -> str:
    y, m, d = (int(v) for v in day.split("-"))
    dt = date(y, m, d)
    return f"{WEEKDAY[dt.isoweekday() % 7]}, {_MONTH[m - 1]} {d}"


async def pay_days(db: Db, booking_ids: list[str], members: dict[str, list[str]]) -> dict[str, str]:
    days: dict[str, str] = {}
    if booking_ids:
        for r in await db.query(repo.BOOKING_DAYS, [booking_ids]):
            days[r["id"]] = time_.format_date_time(r["startsAt"], r["timezone"], {"hour": None, "minute": None})
    registration_ids = list(dict.fromkeys(rid for ids in members.values() for rid in ids))
    if registration_ids:
        own = {r["id"]: r["day"] for r in await db.query(repo.registration_days_sql(), [registration_ids])}
        for key, ids in members.items():
            first_day = sorted(d for rid in ids if (d := own.get(rid)))
            if first_day:
                days[key] = civil_day(first_day[0])
    return days


def claim_date(days: dict[str, str], booking_ids: list[str], registration_ids: list[str]) -> str | None:
    distinct = list(dict.fromkeys(days[rid] for rid in (*booking_ids, *registration_ids) if rid in days))
    return distinct[0] if len(distinct) == 1 else None


async def generic_titles(db: Db, booking_ids: list[str]) -> set[str]:
    if not booking_ids:
        return set()
    return {r["id"] for r in await db.query(repo.BOOKING_TITLES, [booking_ids]) if r["title"] == KIND_LABELS[r["kind"]]}


async def coach_photos(db: Db, booking_ids: list[str], registration_ids: list[str]) -> dict[str, str | None]:
    if not booking_ids and not registration_ids:
        return {}
    return {r["id"]: r["photo"] for r in await db.query(repo.COACH_PHOTOS, [booking_ids, registration_ids])}


async def payer_photos(db: Db, provider_id: str, booking_ids: list[str], registration_ids: list[str]) -> dict[str, PayerArt]:
    if not booking_ids and not registration_ids:
        return {}
    rows = await db.query(repo.payer_photos_sql(), [provider_id, booking_ids, registration_ids])
    return {r["id"]: {"payerId": r["payerId"], "photo": r["photo"]} for r in rows}


def payer_photo_of(art: dict[str, PayerArt], ids: list[str | None]) -> str | None:
    wanted = [uid for uid in ids if uid]
    if not wanted:
        return None
    found = [art.get(uid) for uid in wanted]
    if any(a is None for a in found):
        return None
    records = [a for a in found if a is not None]
    if any(a["payerId"] != records[0]["payerId"] for a in records):
        return None
    if len({a["photo"] for a in records}) != 1:
        return None
    return records[0]["photo"]
