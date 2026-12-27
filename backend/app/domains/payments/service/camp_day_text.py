from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime
from typing import TYPE_CHECKING, Literal
from zoneinfo import ZoneInfo

from app.shared.events_format import camp_days_label, event_days_label, lesson_days_text, short_time
from app.shared.format_groups import name_list
from app.shared.time import format_date_time
from app.shared.time_base import parse, zone_info

if TYPE_CHECKING:
    from app.domains.payments.types import CompletedRow, PendingMember, RefundEventRow


def confirm_day(starts_at: datetime | str, zone: str) -> str:
    return format_date_time(starts_at, zone, {"hour": None, "minute": None})


def refund_when_text(e: RefundEventRow | CompletedRow, days: Sequence[datetime] | None = None) -> str:
    if e["startsAt"] and e["timezone"]:
        day = format_date_time(e["startsAt"], e["timezone"], {"hour": None, "minute": None})
        if (e.get("sameDaySessions") or 1) > 1:
            day += f" at {short_time(e['startsAt'], e['timezone'])}"
        return day
    zone = e["timezone"] or "UTC"
    try:
        zoneinfo = ZoneInfo(zone)
    except Exception:
        zoneinfo = ZoneInfo("UTC")
    seen: dict[str, datetime] = {}
    for d in (days if days is not None else e["refundDays"]) or []:
        moment = (d if isinstance(d, datetime) else datetime.fromisoformat(str(d))).astimezone(zoneinfo)
        seen.setdefault(moment.date().isoformat(), moment)
    dated = sorted(seen)
    if len(dated) == 1:
        base = format_date_time(seen[dated[0]], zone, {"hour": None, "minute": None})
        same = [
            c
            for c in e.get("campStarts") or []
            if (c if isinstance(c, datetime) else datetime.fromisoformat(str(c))).astimezone(zoneinfo).date().isoformat() == dated[0]
        ]
        if len(same) > 1:
            base += f" at {short_time(seen[dated[0]], zone)}"
        return base
    return event_days_label(dated)


def camp_days_text(days: Sequence[datetime | str], zone: str, camp_days: Sequence[datetime | str] | None = None) -> str:
    camp = camp_days if camp_days is not None else days
    labeled = camp_days_label(days, camp, zone)
    if labeled is not None:
        return labeled
    zoned = [parse(day).astimezone(zone_info(zone)) for day in days]
    first = zoned[0].year if zoned else None
    labels = []
    for day, moment in zip(days, zoned, strict=True):
        options: dict[str, object] = {"weekday": None, "hour": None, "minute": None}
        if moment.year != first:
            options["year"] = "numeric"
        labels.append(format_date_time(day, zone, options))
    return name_list(labels)


def _as_day(at: datetime | str, zone: str):
    moment = at if isinstance(at, datetime) else datetime.fromisoformat(at)
    return moment.astimezone(ZoneInfo(zone)).date()


def several_lessons_text(rows: Sequence[PendingMember] | Sequence[CompletedRow], *, short: bool = False) -> str | None:
    days = {parse(row["startsAt"]): (row.get("sameDaySessions") or 1) > 1 for row in rows if row["startsAt"]}
    return lesson_days_text(days.items(), rows[0]["timezone"], short=short) if len(days) > 1 else None


def for_lesson_text(starts_at: datetime | str, occurrence_zone: str, at: datetime | str, view_zone: str, same_day: int = 1) -> str | None:
    if _as_day(starts_at, occurrence_zone) == _as_day(at, view_zone):
        return None
    day = confirm_day(starts_at, occurrence_zone)
    if same_day > 1:
        day += f" at {short_time(starts_at, occurrence_zone)}"
    return f"For {day}"


def for_camp_text(
    days: Sequence[datetime | str],
    occurrence_zone: str,
    at: datetime | str,
    view_zone: str,
    weekday: bool = False,
    camp_days: Sequence[datetime | str] | None = None,
) -> str | None:
    if not days:
        return None
    if len(days) == 1 and _as_day(days[0], occurrence_zone) == _as_day(at, view_zone):
        return None
    billed = days
    camp = camp_days if camp_days is not None else billed
    shared = camp_days_label(billed, camp, occurrence_zone, weekday=weekday)
    if shared is not None:
        return f"For {shared}"
    days_text = name_list([confirm_day(day, occurrence_zone) for day in days]) if weekday else camp_days_text(days, occurrence_zone)
    return f"For {days_text}"


def completed_for_text(
    *,
    kind: Literal["purchase", "registration", "lesson"],
    camp_days: Sequence[datetime | str] | None,
    starts_at: datetime | str | None,
    timezone: str,
    at: datetime | str,
    zone: str,
    refund: bool = False,
    camp_starts: Sequence[datetime | str] | None = None,
) -> str | None:
    if kind == "purchase":
        return None
    if kind == "registration" and camp_days:
        return for_camp_text(camp_days, timezone, at, zone, refund, camp_starts)
    if starts_at:
        return for_lesson_text(starts_at, timezone, at, zone)
    return None
