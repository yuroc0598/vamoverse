import re
from datetime import date, datetime, timedelta
from typing import Any, Literal
from zoneinfo import ZoneInfo

from app.core import clock
from app.core.db import Db
from app.core.text import fill
from app.domains.calendar.types import Action, ActionConfirm, TodoCardX, TodoPerson
from app.domains.payments.service.camp_day_text import camp_days_text
from app.domains.payments.types import ToPayItem
from app.domains.schedule.service.series_notice import days_text, lessons_noun
from app.domains.todo.repo import todo_list as repo
from app.domains.todo.types import PayerArt, TodoBooking
from app.shared import time as time_
from app.shared.action_request import ADDRESSES, ActionRequest, action_request
from app.shared.names import first_name
from app.shared.wording import CLAIMS_COPY, KIND_LABELS, TODO_LIST_COPY

T = TODO_LIST_COPY
ActionData = dict[str, str | bool | int | list[str] | None]
WEEKDAY = ("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")
_MONTH = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
_WS = r"[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]"


_PAY_TOKEN = re.compile(r"\{(coach|fee|amount|what|date)\}")


def fill_pay(template: str, values: dict[str, str]) -> str:
    return _PAY_TOKEN.sub(lambda m: values[m.group(1)] if m.group(1) in values else m.group(0), template)


def what_text(title: str, starts_at: Any, timezone: str, player_name: str, payer_name: str) -> str:
    kid = first_name(player_name)
    if starts_at and player_name == payer_name:
        return fill(CLAIMS_COPY["forOwnLesson"], date=time_.format_date_time(starts_at, timezone, {"hour": None, "minute": None}))
    if starts_at:
        return fill(CLAIMS_COPY["forLesson"], kid=kid, date=time_.format_date_time(starts_at, timezone, {"hour": None, "minute": None}))
    return fill(CLAIMS_COPY["forEvent"], kid=kid, title=title)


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
    data: ActionData,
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


def series_key(offering_id: str, player_id: str | None) -> str:
    return f"{offering_id}:{player_id}"


def invite_title(title: str, who: str) -> str:
    main = title_main(title)
    return main if who == T["you"] else f"{main} for {who}"


def title_main(raw: str) -> str:
    return re.sub(r"\s*\([^()]*\)\s*$", "", raw).strip()


def title_for_self(who: str) -> str | None:
    return None if who == T["you"] else f"for {who}"


def overdue_before(due: datetime | None, starts_at: datetime | None) -> bool:
    now = clock.business_now()
    if due is not None and due <= now:
        return True
    return starts_at is not None and starts_at <= now


def span_range(starts_at: datetime, ends_at: datetime, timezone: str) -> str:
    new_time = short_time(ends_at, timezone)
    old_time = short_time(starts_at, timezone)
    m = re.search(r" (AM|PM)\Z", old_time)
    if m:
        old_time = old_time[: m.start()] + ("" if new_time.endswith(m.group(0)) else m.group(0))
    return f"{old_time}–{new_time}"


def rule_day(at: datetime, timezone: str) -> str:
    zone = ZoneInfo(timezone)
    day = at.astimezone(zone).date()
    today = clock.business_now().astimezone(zone).date()
    time = short_time(at, timezone)
    if day == today:
        return f"today {time}"
    if day == today + timedelta(days=1):
        return f"tomorrow {time}"
    return f"{civil_day(day.isoformat())}, {time}"


def is_overdue(card: TodoCardX) -> bool:
    return card["kind"] in ("offer", "invite", "event_invite") and bool((card.get("r6") or {}).get("overdue"))


def invite_context(coach: str, who: str, rest: str) -> str:
    base = f"{first_name(coach)} invited {who}"
    return f"{base} \u00b7 {rest}" if rest else base


def invite_text(coach: str, who: str, title: str, day: str) -> tuple[str, str, str]:
    return (
        invite_title(title, who),
        invite_context(coach, who, day),
        fill(T["invited"], coach=coach, who=who, title=title, when=day),
    )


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


SESSION_KIND = {"private": "lesson", "semi_private": "group", "group": "group", "hitting": "hitting"}


def day_parts(starts_at: datetime, timezone: str, changed: bool, old_place: str = "", new_place: str = "") -> dict[str, Any]:
    local = starts_at.astimezone(ZoneInfo(timezone))
    out: dict[str, Any] = {"date": local.date().isoformat(), "label": str(local.day), "changed": changed}
    if old_place or new_place:
        out["oldPlace"] = old_place
        out["newPlace"] = new_place
    return out


def day_of(date_text: str) -> dict[str, Any]:
    day = date.fromisoformat(date_text)
    return {"date": date_text, "label": str(day.day), "changed": False}


async def pay_day_parts(db: Db, booking_ids: list[str], members: dict[str, list[str]]) -> tuple[dict[str, list[dict[str, Any]]], dict[str, str]]:
    days: dict[str, list[dict[str, Any]]] = {}
    kinds: dict[str, str] = {}
    if booking_ids:
        for r in await db.query(repo.BOOKING_DAYS, [booking_ids]):
            days[r["id"]] = [day_parts(r["startsAt"], r["timezone"], False)]
            kinds[r["id"]] = SESSION_KIND.get(r["kind"], "lesson")
    registration_ids = list(dict.fromkeys(rid for ids in members.values() for rid in ids))
    if registration_ids:
        own: dict[str, list[str]] = {}
        for r in await db.query(repo.reg_all_days_sql(), [registration_ids]):
            own.setdefault(r["id"], []).append(r["day"])
        for key, ids in members.items():
            distinct = sorted({d for rid in ids for d in own.get(rid, [])})
            if distinct:
                days[key] = [day_of(d) for d in distinct]
            kinds[key] = "camp"
    return days, kinds


async def pay_days(db: Db, booking_ids: list[str], members: dict[str, list[str]]) -> dict[str, str]:
    days: dict[str, str] = {}
    if booking_ids:
        for r in await db.query(repo.BOOKING_DAYS, [booking_ids]):
            days[r["id"]] = time_.format_date_time(r["startsAt"], r["timezone"], {"hour": None, "minute": None})
    registration_ids = list(dict.fromkeys(rid for ids in members.values() for rid in ids))
    if registration_ids:
        own: dict[str, list[tuple[datetime, str]]] = {}
        for r in await db.query(repo.CLAIM_REG_DAYS, [registration_ids]):
            own.setdefault(r["id"], []).append((r["startsAt"], r["timezone"]))
        for key, ids in members.items():
            starts = sorted({at for rid in ids for at in own.get(rid, [])})
            if len(starts) > 1:
                days[key] = camp_days_text([at for at, _ in starts], starts[0][1])
            elif starts:
                days[key] = time_.format_date_time(starts[0][0], starts[0][1], {"hour": None, "minute": None})
    return days


def claim_date(days: dict[str, str], booking_ids: list[str], registration_ids: list[str]) -> str | None:
    distinct = list(dict.fromkeys(days[rid] for rid in (*booking_ids, *registration_ids) if rid in days))
    return distinct[0] if len(distinct) == 1 else None


async def claim_kid_names(db: Db, booking_ids: list[str], registration_ids: list[str]) -> list[str]:
    rows = await db.query(repo.CLAIM_NAMES, [booking_ids or [], registration_ids or []]) if (booking_ids or registration_ids) else []
    return list(dict.fromkeys(first_name(r["playerName"]) for r in rows))


async def claim_days_text(db: Db, booking_ids: list[str], registration_ids: list[str], single: str | None) -> str | None:
    starts: list[tuple[Any, str]] = []
    if booking_ids:
        starts.extend((r["startsAt"], r["timezone"]) for r in await db.query(repo.BOOKING_DAYS, [booking_ids]))
    if registration_ids:
        starts.extend((r["startsAt"], r["timezone"]) for r in await db.query(repo.CLAIM_REG_DAYS, [registration_ids]))
    days = sorted({at if isinstance(at, datetime) else datetime.fromisoformat(str(at)) for at, _ in starts})
    if len(days) <= 1:
        return single
    return camp_days_text(days, starts[0][1])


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
