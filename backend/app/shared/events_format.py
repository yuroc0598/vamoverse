from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from typing import Literal

from app.core.numbers import to_text
from app.core.whitespace import SPACE
from app.shared.format_money import format_money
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


def host_status_of(status: str | None) -> HostStatus:
    return _KNOWN_HOST.get(status or "", "invited")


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


_SHORT_WEEKDAYS = ("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")


def _plain_days(text: str) -> str:
    return _DASH_RUN.sub("-", text.lower())


def option_days_text(dates: list[str], label: str = "") -> str:
    if not dates:
        return ""
    ordered = sorted(dates)
    moments = [_utc_day(s) for s in ordered]
    consecutive = all((moments[i] - moments[i - 1]).days == 1 for i in range(1, len(moments)))
    names = [_SHORT_WEEKDAYS[m.weekday() + 1 if m.weekday() < 6 else 0] for m in moments]
    if len(ordered) == 1:
        weekdays = names[0]
    elif consecutive:
        weekdays = names[0] + "\u2013" + names[-1]
    else:
        weekdays = ", ".join(names)
    span = event_date_range(ordered[0], ordered[-1])
    if _plain_days(weekdays) in _plain_days(label):
        return span
    return weekdays + " · " + span


def option_seats_text(seats_left: int, waiting: int) -> str:
    if seats_left > 0:
        one, many = OPTION_SEATS_COPY["left"].split("|")
        return (one if seats_left == 1 else many).replace("{n}", str(seats_left))
    if waiting:
        return OPTION_SEATS_COPY["fullWaiting"].replace("{n}", str(waiting))
    return OPTION_SEATS_COPY["full"]


def refund_rule_label(full_refund_days_before: int, late_refund_pct: int) -> str:
    if full_refund_days_before == 0:
        full = "Full refund until the first day"
    else:
        full = "Full refund until " + to_text(float(full_refund_days_before)) + " day" + ("" if full_refund_days_before == 1 else "s") + " before the first day"
    if full_refund_days_before == 0:
        late = ""
    elif late_refund_pct:
        late = ", then " + to_text(float(late_refund_pct)) + "% back"
    else:
        late = ", then no refund"
    return full + late + "; no refunds once it starts."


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
