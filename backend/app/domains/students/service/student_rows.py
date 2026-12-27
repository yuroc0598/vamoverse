from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Literal
from zoneinfo import ZoneInfo

from app.core import clock, text
from app.shared.events_format import event_date_range
from app.shared.format import format_money, lesson_what, mark_paid_confirm, payment_label
from app.shared.time import format_date_time, format_session_range, today_in
from app.shared.wording import EVENT_STATUS_LABELS, INVITE_COPY, REGISTRATION_STATUS_LABELS, ROSTER_STATUS_LABELS, STUDENT_COPY

if TYPE_CHECKING:
    from app.domains.students.types import CampDayRow, CampDbRow, ComingCamp, ComingLesson, ComingRow, StatusLabels, StudentLesson

WEEKDAY_PLURAL = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]


def _page_kind(kind: str) -> Literal["private", "group", "hitting"]:
    return "group" if kind == "semi_private" else kind  # type: ignore[return-value]


def _camp_kind(kind: str) -> Literal["camp", "tournament"]:
    return "tournament" if kind == "match" else "camp"


def _label(labels: StatusLabels, status: str) -> str:
    entry = labels.get(status)
    if isinstance(entry, dict):
        value = entry.get("label")
        return status if value is None else value
    if entry is None:
        return status
    return entry if isinstance(entry, str) else status


def _hm(d: datetime, time_zone: str) -> str:
    z = d.astimezone(ZoneInfo(time_zone))
    hour = z.hour % 12 or 12
    minute = f":{z.minute:02d}" if z.minute else ""
    meridiem = "PM" if z.hour >= 12 else "AM"
    return f"{hour}{minute} {meridiem}"


def time_span(starts_at: datetime, ends_at: datetime, time_zone: str) -> str:
    a = _hm(starts_at, time_zone)
    b = _hm(ends_at, time_zone)
    if text.cut(a, -2) == text.cut(b, -2):
        return f"{text.cut(a, 0, -3)}–{b}"
    return f"{a}–{b}"


def _lesson_payment_text(lesson: StudentLesson, unpaid: int) -> str | None:
    if unpaid > 0:
        return text.fill(STUDENT_COPY["notPaidYet"], amount=format_money(unpaid))
    if lesson["status"] == "invited":
        return None
    label = payment_label(lesson["paymentStatus"], lesson["payMethod"])
    if not label:
        return None
    suffix = f" \u00b7 {format_money(lesson['priceCents'])}" if lesson["priceCents"] > 0 and lesson["paymentStatus"] in ("paid", "paid_external") else ""
    return f"{label}{suffix}"


def _append_series_rows(lesson_rows: list[ComingLesson], coming_rows: list[ComingRow], lesson: StudentLesson, series: list[StudentLesson]) -> None:
    days = ", ".join(WEEKDAY_PLURAL[d] for d in lesson["weekdays"])
    when_text = f"{days} {time_span(lesson['startsAt'], lesson['endsAt'], lesson['timezone'])} \u00b7 {len(series)} weeks"
    lesson_rows.append(
        {
            "sessionId": lesson["sessionId"],
            "eventId": None,
            "title": lesson["title"],
            "kind": _page_kind(lesson["kind"]),
            "whenText": when_text,
            "statusLabel": STUDENT_COPY["notConfirmed"],
        }
    )
    coming_rows.append(
        {
            "sessionId": lesson["sessionId"],
            "eventId": None,
            "bookingId": lesson["bookingId"],
            "kind": lesson["kind"],
            "title": lesson["title"],
            "whenText": when_text,
            "statusLabel": STUDENT_COPY["notConfirmed"],
            "paymentText": None,
            "amountCents": 0,
            "markPaidConfirm": None,
        }
    )


def _charged_text(lesson: StudentLesson) -> str:
    if lesson["paymentStatus"] == "charging":
        return str(INVITE_COPY["charging"])
    return text.fill(
        INVITE_COPY["chargedOn"],
        date=format_date_time(
            lesson["startsAt"] - timedelta(hours=lesson["windowHours"]),
            lesson["timezone"],
            {"hour": None, "minute": None},
        ),
    )


def _append_single_rows(lesson_rows: list[ComingLesson], coming_rows: list[ComingRow], lesson: StudentLesson, player_name: str) -> None:
    when_text = format_session_range(lesson["startsAt"], lesson["endsAt"], lesson["timezone"])
    status_label = _label(ROSTER_STATUS_LABELS, lesson["status"])
    lesson_rows.append(
        {
            "sessionId": lesson["sessionId"],
            "eventId": None,
            "title": lesson["title"],
            "kind": _page_kind(lesson["kind"]),
            "whenText": when_text,
            "statusLabel": status_label,
        }
    )
    auto_card = lesson["payMethod"] == "card" and lesson["cardTiming"] == "day_before" and lesson["paymentStatus"] in ("due", "charging")
    if auto_card:
        coming_rows.append(
            {
                "sessionId": lesson["sessionId"],
                "eventId": None,
                "bookingId": lesson["bookingId"],
                "kind": lesson["kind"],
                "title": lesson["title"],
                "whenText": when_text,
                "statusLabel": status_label,
                "amountCents": 0,
                "paymentText": _charged_text(lesson),
                "markPaidConfirm": None,
            }
        )
        return
    unpaid = lesson["unpaidCents"]
    coming_rows.append(
        {
            "sessionId": lesson["sessionId"],
            "eventId": None,
            "bookingId": lesson["bookingId"],
            "kind": lesson["kind"],
            "title": lesson["title"],
            "whenText": when_text,
            "statusLabel": status_label,
            "amountCents": unpaid,
            "paymentText": _lesson_payment_text(lesson, unpaid),
            "markPaidConfirm": mark_paid_confirm(player_name, unpaid, lesson_what(lesson["title"], lesson["startsAt"], lesson["timezone"]))
            if unpaid > 0
            else None,
        }
    )


def lesson_rows(lessons: list[StudentLesson], player_name: str) -> tuple[list[ComingLesson], list[ComingRow]]:
    coming_rows: list[ComingRow] = []
    invited_series: dict[str, list[StudentLesson]] = {}
    for lesson in lessons:
        if lesson["status"] == "invited" and lesson["weekdays"]:
            invited_series.setdefault(lesson["offeringId"] or "", []).append(lesson)
    rows: list[ComingLesson] = []
    grouped: set[str] = set()
    for lesson in lessons:
        series = invited_series.get(lesson["offeringId"] or "")
        if lesson["status"] == "invited" and series and len(series) > 1:
            if (lesson["offeringId"] or "") in grouped:
                continue
            grouped.add(lesson["offeringId"] or "")
            _append_series_rows(rows, coming_rows, lesson, series)
            continue
        _append_single_rows(rows, coming_rows, lesson, player_name)
    return rows, coming_rows


def with_camp_days(
    rows: list[ComingLesson], coming: list[ComingRow], days: list[CampDayRow], starts: dict[str, datetime]
) -> tuple[list[ComingLesson], list[ComingRow]]:
    starts = {**starts, **{d["dayId"]: d["startsAt"] for d in days}}
    for d in days:
        when_text = format_session_range(d["startsAt"], d["endsAt"], d["timezone"])
        status = _label(REGISTRATION_STATUS_LABELS, d["status"])
        kind = _camp_kind(d["kind"])
        rows.append({"sessionId": d["dayId"], "eventId": d["eventId"], "title": d["title"], "kind": kind, "whenText": when_text, "statusLabel": status})
        coming.append(
            {
                "sessionId": d["dayId"],
                "eventId": d["eventId"],
                "bookingId": None,
                "kind": kind,
                "title": d["title"],
                "whenText": when_text,
                "statusLabel": status,
                "paymentText": None,
                "amountCents": 0,
                "markPaidConfirm": None,
            }
        )
    return sorted(rows, key=lambda r: starts[r["sessionId"]]), sorted(coming, key=lambda r: starts[r["sessionId"]])


def camp_rows(camps: list[CampDbRow]) -> list[ComingCamp]:
    now = clock.business_now()
    out: list[ComingCamp] = []
    for c in camps:
        today = today_in(c["timezone"], now)
        gone = c["eventStatus"] == "cancelled" or c["schedEndDate"] is None
        past = c["schedEndDate"] is not None and c["schedEndDate"] < today
        out.append(
            {
                "eventId": c["eventId"],
                "registrationId": c["registrationId"],
                "title": c["title"],
                "kind": _camp_kind(c["kind"]),
                "dateText": event_date_range(c["startDate"], c["endDate"]),
                "over": gone or past,
                "statusLabel": (
                    EVENT_STATUS_LABELS["cancelled"]
                    if gone
                    else (c["status"] if REGISTRATION_STATUS_LABELS.get(c["status"]) is None else REGISTRATION_STATUS_LABELS[c["status"]])
                ),
            }
        )
    return out
