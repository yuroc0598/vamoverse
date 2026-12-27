from __future__ import annotations

import re
from collections.abc import Collection, Iterable, Sequence
from datetime import UTC, datetime, timedelta
from typing import Literal

from app.core.numbers import to_text
from app.core.whitespace import SPACE
from app.shared.format_money import format_money
from app.shared.time_base import parse, zone_info
from app.shared.wording import OPTION_SEATS_COPY

EventKind = Literal["camp", "match"]
HostStatus = Literal["creator", "accepted", "invited", "pending_host_approval", "declined", "removed"]

_DASH_RUN = re.compile(f"[{re.escape(SPACE)}\u2013\u2014-]+")


_KNOWN_HOST: dict[str, HostStatus] = {
    "creator": "creator",
    "accepted": "accepted",
    "pending_host_approval": "pending_host_approval",
    "declined": "declined",
    "removed": "removed",
}


def no_days_text(title: str) -> str:
    return f"{title} was cancelled. No days remain."


def host_status_of(status: str | None) -> HostStatus:
    return _KNOWN_HOST.get(status or "", "invited")


def event_bill_title(title: str, label: str | None, kind: str) -> str:
    if kind == "match" and label:
        return f"{title} · {label}"
    return title


def host_has_perms(status: str | None) -> bool:
    return host_status_of(status) == "accepted" or host_status_of(status) == "creator"


def _utc_day(date_text: str) -> datetime:
    year, month, day = (int(v) for v in date_text.split("-"))
    total = year * 12 + (month - 1)
    norm_year, norm_month = divmod(total, 12)
    base = datetime(norm_year, norm_month + 1, 1, tzinfo=UTC)
    return base + timedelta(days=day - 1)


_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def _fmt(moment: datetime, with_year: bool) -> str:
    text = _MONTHS[moment.month - 1] + " " + str(moment.day)
    return text + ", " + str(moment.year) if with_year else text


def event_date_range(start: str, end: str) -> str:
    first = _utc_day(start)
    last = _utc_day(end)
    if start == end:
        return _fmt(first, False)
    if first.year != last.year:
        return _fmt(first, True) + " \u2013 " + _fmt(last, True)
    if first.month == last.month:
        return _fmt(first, False) + "\u2013" + str(last.day)
    return _fmt(first, False) + " \u2013 " + _fmt(last, False)


def event_days_label(dates: list[str], *, short: bool = False) -> str:
    ordered = sorted(set(dates))
    if not ordered:
        return ""
    if len(ordered) == 1:
        return _fmt(_utc_day(ordered[0]), False)
    moments = [_utc_day(s) for s in ordered]
    if all((moments[i] - moments[i - 1]).days == 1 for i in range(1, len(moments))):
        return event_date_range(ordered[0], ordered[-1])
    parts = []
    for i, moment in enumerate(moments):
        if i == 0 or moment.month != moments[i - 1].month or moment.year != moments[i - 1].year:
            parts.append(_fmt(moment, moment.year != moments[0].year))
        else:
            parts.append(str(moment.day))
    if short:
        return ", ".join(parts)
    if len(parts) == 2 and parts[1] == str(moments[1].day):
        parts[1] = _fmt(moments[1], moments[1].year != moments[0].year)
    return ", ".join(parts[:-1]) + " and " + parts[-1]


_SHORT_WEEKDAYS = ("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")


def camp_days_label(billed: Sequence[datetime | str], camp: Sequence[datetime | str], time_zone: str, *, weekday: bool = False) -> str | None:
    zone = zone_info(time_zone)
    billed_days = [(moment.astimezone(zone).date().isoformat(), moment) for moment in sorted({parse(at) for at in billed})]
    camp_days = [moment.astimezone(zone).date().isoformat() for moment in {parse(at) for at in camp}]
    counts: dict[str, int] = {}
    for date_text in camp_days:
        counts[date_text] = counts.get(date_text, 0) + 1
    if not any(counts.get(date_text, 0) > 1 for date_text, _ in billed_days):
        return None
    years = {moment.year for moment in (_utc_day(d) for d, _ in billed_days)}
    parts = []
    for date_text in sorted({d for d, _ in billed_days}):
        moment = _utc_day(date_text)
        head = _fmt(moment, len(years) > 1)
        if weekday:
            head = f"{_SHORT_WEEKDAYS[(moment.weekday() + 1) % 7]}, {head}"
        if counts.get(date_text, 0) > 1:
            times = [t for d, t in billed_days if d == date_text]
            parts.append(f"{head} at {' and '.join(short_time(t, time_zone) for t in times)}")
        else:
            parts.append(head)
    if len(parts) == 1:
        return parts[0]
    return ", ".join(parts[:-1]) + " and " + parts[-1]


def _plain_days(text: str) -> str:
    return _DASH_RUN.sub("-", text.lower())


def short_time(starts_at: datetime | str, time_zone: str) -> str:
    zoned = parse(starts_at).astimezone(zone_info(time_zone))
    hour = zoned.hour % 12 or 12
    suffix = "AM" if zoned.hour < 12 else "PM"
    return f"{hour} {suffix}" if zoned.minute == 0 else f"{hour}:{zoned.minute:02d} {suffix}"


def lesson_days_text(lessons: Iterable[tuple[datetime | str, bool]], time_zone: str, *, short: bool = False) -> str:
    zone = zone_info(time_zone)
    days: dict[str, list[datetime]] = {}
    timed: set[str] = set()
    for at, shares_its_day in sorted({parse(starts_at): shares for starts_at, shares in lessons}.items()):
        day = at.astimezone(zone).date().isoformat()
        days.setdefault(day, []).append(at)
        if shares_its_day or len(days[day]) > 1:
            timed.add(day)
    ordered = list(days)
    in_a_row = len(ordered) > 1 and not timed and (_utc_day(ordered[-1]) - _utc_day(ordered[0])).days == len(ordered) - 1
    if short and in_a_row:
        return event_date_range(ordered[0], ordered[-1])
    names = [_fmt(_utc_day(day), False) for day in ordered]
    if short and len(ordered) > 3:
        return f"{len(ordered)} days from {names[0]} to {names[-1]}"
    parts = [
        f"{name} at {' and '.join(short_time(at, time_zone) for at in days[day])}" if day in timed else name for day, name in zip(ordered, names, strict=True)
    ]
    return ", ".join(parts[:-1]) + " and " + parts[-1] if len(parts) > 1 else "".join(parts)


def event_session_label(sessions: Sequence[tuple[str, datetime | str]], time_zone: str, shared_dates: Collection[str] = ()) -> str:
    by_date: dict[str, list[datetime | str]] = {}
    for date_text, starts_at in sessions:
        by_date.setdefault(date_text, []).append(starts_at)
    ordered = sorted(by_date)
    if not ordered:
        return ""
    named = [len(by_date[d]) > 1 or d in shared_dates for d in ordered]
    if len(ordered) == 1 and not named[0]:
        return _fmt(_utc_day(ordered[0]), False)
    moments = [_utc_day(s) for s in ordered]
    if not any(named) and all((moments[i] - moments[i - 1]).days == 1 for i in range(1, len(moments))):
        return event_date_range(ordered[0], ordered[-1])
    parts = []
    for i, date_text in enumerate(ordered):
        moment = moments[i]
        year = moment.year != moments[0].year
        times = sorted(by_date[date_text])
        if named[i]:
            parts.append(f"{_fmt(moment, year)} at {' and '.join(short_time(t, time_zone) for t in times)}")
        elif i == 0 or moment.month != moments[i - 1].month or year:
            parts.append(_fmt(moment, year))
        else:
            parts.append(str(moment.day))
    if len(parts) == 2 and parts[1] == str(moments[1].day):
        parts[1] = _fmt(moments[1], moments[1].year != moments[0].year)
    if len(parts) == 1:
        return parts[0]
    return ", ".join(parts[:-1]) + " and " + parts[-1]


def option_days_text(
    dates: list[str],
    label: str = "",
    *,
    sessions: Sequence[tuple[str, datetime | str]] | None = None,
    time_zone: str | None = None,
    shared_dates: Collection[str] = (),
) -> str:
    if not dates:
        return ""
    ordered = sorted(set(dates))
    moments = [_utc_day(s) for s in ordered]
    consecutive = all((moments[i] - moments[i - 1]).days == 1 for i in range(1, len(moments)))
    names = [_SHORT_WEEKDAYS[m.weekday() + 1 if m.weekday() < 6 else 0] for m in moments]
    span = event_days_label(ordered)
    shared = False
    if sessions and time_zone:
        by_date: dict[str, list[datetime | str]] = {}
        for date_text, starts_at in sessions:
            by_date.setdefault(date_text, []).append(starts_at)
        if any(len(v) > 1 or day in shared_dates for day, v in by_date.items()):
            span = event_session_label(sessions, time_zone, shared_dates)
            shared = True
    if len(ordered) == 1:
        if _plain_days(names[0]) in _plain_days(label):
            return span
        return f"{names[0]}, {span}"
    if not consecutive and not shared:
        if _plain_days(", ".join(names)) in _plain_days(label):
            return event_days_label(ordered)
        first_year = moments[0].year
        parts = [f"{name}, {_fmt(moment, moment.year != first_year)}" for name, moment in zip(names, moments, strict=True)]
        return ", ".join(parts[:-1]) + f" and {parts[-1]}" if len(parts) > 2 else f"{parts[0]} and {parts[1]}"
    weekdays = names[0] + "–" + names[-1] if consecutive else ", ".join(names)
    if _plain_days(weekdays) in _plain_days(label):
        return span
    return weekdays + " · " + span


_DAY_LABEL = re.compile(r"^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+([a-z]{3})[a-z]*\s+(\d{1,2})$", re.IGNORECASE)
_ALL_DAYS_LABEL = re.compile(r"^all\s+(\d+)\s+days?$", re.IGNORECASE)


def refresh_option_label(label: str, covered_days: int) -> str:
    if _DAY_LABEL.match(label.strip()):
        return ""
    if _ALL_DAYS_LABEL.match(label.strip()):
        return f"All {covered_days} day" if covered_days == 1 else f"All {covered_days} days"
    return label


def option_seats_text(seats_left: int, waiting: int) -> str:
    if seats_left > 0:
        one, many = OPTION_SEATS_COPY["left"].split("|")
        return (one if seats_left == 1 else many).replace("{n}", str(seats_left))
    if waiting:
        return OPTION_SEATS_COPY["fullWaiting"].replace("{n}", str(waiting))
    return OPTION_SEATS_COPY["full"]


def refund_rule_label(full_refund_days_before: int, late_refund_pct: int) -> str:
    if full_refund_days_before == 0:
        free = "Free to cancel until the first day."
    elif full_refund_days_before == 1:
        free = "Free to cancel until 1 day before the first day."
    else:
        free = f"Free to cancel until {full_refund_days_before} days before the first day."
    if late_refund_pct >= 100:
        late = "After that, the late fee is nothing."
    elif late_refund_pct == 50:
        late = "After that, the late fee is half the price."
    elif late_refund_pct <= 0:
        late = "After that, the late fee is the full price."
    else:
        late = f"After that, the late fee is {100 - late_refund_pct}% of the price."
    if full_refund_days_before == 0:
        return f"{free} Once it has started, it's the full price."
    return f"{free} {late} Once it has started, it's the full price."


def age_range_label(low: int | None, high: int | None) -> str | None:
    if low is not None and high is not None:
        return "Ages " + to_text(float(low)) + "\u2013" + to_text(float(high))
    if low is not None:
        return "Ages " + to_text(float(low)) + "+"
    if high is not None:
        return "Up to age " + to_text(float(high))
    return None


def price_from_label(cents: int, methods: list[str]) -> str:
    if cents <= 0 or not methods:
        return "Free"
    return "From " + format_money(cents)


def short_date(date: str) -> str:
    return _fmt(_utc_day(date), False)
