from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any, Literal

from app.core.text import fill
from app.domains.schedule.service.series_notice import days_text, lessons_noun
from app.shared.events_format import event_date_range
from app.shared.format import format_money, window_text
from app.shared.time import format_date_time, today_in
from app.shared.time_display import format_time
from app.shared.wording import INVITE_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import SpanText


def _as_dt(at: str | datetime) -> datetime:
    if isinstance(at, datetime):
        return at
    parsed = datetime.fromisoformat(at)
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)


def _weekday(date_text: str) -> int:
    return (datetime.fromisoformat(date_text).weekday() + 1) % 7


def span_text(starts: Sequence[Mapping[str, Any]], time_zone: str, plural: bool = True) -> SpanText:
    dates = sorted(today_in(time_zone, _as_dt(s["startsAt"])) for s in starts)
    weekdays = sorted({_weekday(today_in(time_zone, _as_dt(s["startsAt"]))) for s in starts})
    return {"days": days_text(weekdays, plural), "range": event_date_range(dates[0], dates[-1])}


def dates_list_text(starts: Sequence[Mapping[str, Any]], time_zone: str) -> str:
    days: dict[str, list[str]] = {}
    for s in sorted(starts, key=lambda s: _as_dt(s["startsAt"])):
        day = format_date_time(s["startsAt"], time_zone, {"weekday": None, "hour": None, "minute": None})
        days.setdefault(day, []).append(format_time(s["startsAt"], time_zone))
    parts = [f"{day} at {' and '.join(times)}" for day, times in days.items()]
    if len(parts) < 2:
        return parts[0] if parts else ""
    return f"{', '.join(parts[:-1])}, and {parts[-1]}"


def cancelled_many_text(name: str, kind: Literal["private", "semi_private", "group", "hitting"], sessions: Sequence[Mapping[str, Any]], time_zone: str) -> str:
    span = span_text(sessions, time_zone)
    return fill(INVITE_COPY["cancelledMany"], name=name, n=str(len(sessions)), lessons=lessons_noun(kind), days=span["days"], range=span["range"])


def you_cancelled_text(whose: str, sessions: Sequence[Mapping[str, Any]], time_zone: str) -> str:
    span = span_text(sessions, time_zone, False)
    return fill(INVITE_COPY["youCancelled"], whose=whose, n=str(len(sessions)), day=span["days"], range=span["range"])


def all_cancelled_text(sessions: Sequence[Mapping[str, Any]], time_zone: str) -> str:
    span = span_text(sessions, time_zone)
    return fill(INVITE_COPY["allCancelled"], n=str(len(sessions)), days=span["days"], range=span["range"])


def confirmed_many_text(
    name: str,
    kind: Literal["private", "semi_private", "group", "hitting"],
    sessions: Sequence[Mapping[str, Any]],
    time_zone: str,
    paying: str = "",
) -> str:
    span = span_text(sessions, time_zone)
    return fill(
        INVITE_COPY["confirmedMany"],
        name=name,
        n=str(len(sessions)),
        lessons=lessons_noun(kind),
        days=span["days"],
        range=span["range"],
        paying=f" · {paying}" if paying else "",
    )


def paying_text(b: Mapping[str, Any], window_hours: float = 24) -> str:
    if b["paymentStatus"] == "credit":
        return INVITE_COPY["payingPackage"]
    if b["payMethod"] == "card":
        if b["paymentStatus"] == "paid":
            return INVITE_COPY["paidCard"]
        if b["cardTiming"] == "day_before":
            return fill(INVITE_COPY["payingDayBefore"], window=window_text(int(window_hours)))
        return INVITE_COPY["payingCardAfter"]
    if b["payMethod"] == "cash":
        return INVITE_COPY["payingCash"]
    if b["payMethod"] == "venmo":
        return fill(INVITE_COPY["payingBy"], method="Venmo")
    if b["payMethod"] == "zelle":
        return fill(INVITE_COPY["payingBy"], method="Zelle")
    return ""


def series_line(sessions: Sequence[Mapping[str, Any]], time_zone: str, price_cents: int) -> str:
    span = span_text(sessions, time_zone)
    line = fill(INVITE_COPY["seriesLine"], days=span["days"], range=span["range"], n=str(len(sessions)))
    return line.replace("{price} each", f"{format_money(price_cents)} each" if price_cents > 0 else "free", 1)
