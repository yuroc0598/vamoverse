from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING
from zoneinfo import ZoneInfo

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.payments.service.paid_fix import mark_paid_ways, paid_fixes
from app.domains.progress.service.lessons import coach_lesson_history
from app.domains.students.repo import students as repo
from app.domains.students.service.blocks import pair_block_state, provider_user_id
from app.domains.students.service.client_list import list_clients
from app.shared.events_format import event_date_range
from app.shared.format import format_money, lesson_what, mark_paid_confirm, not_paid_amount, payment_label, presented_kind, student_coming_up_title
from app.shared.format_lessons import OfferingKind
from app.shared.names import first_name
from app.shared.time import format_date_time, format_session_range
from app.shared.wording import INVITE_COPY, REGISTRATION_STATUS_LABELS, ROSTER_STATUS_LABELS, STUDENT_COPY

if TYPE_CHECKING:
    from app.domains.payments.types import MarkPaidWays, PaidFix
    from app.domains.students.types import (
        CampDbRow,
        ComingCamp,
        ComingLesson,
        ComingRow,
        GoneLesson,
        OwedCampRow,
        OwedLessonRow,
        OwedRow,
        Paid,
        PaidDbRow,
        Prepaid,
        PrepaidClient,
        PrepaidDbRow,
        PrepaidRow,
        StatusLabels,
        StudentLesson,
        StudentPage,
    )


def _label(labels: StatusLabels, status: str) -> str:
    entry = labels.get(status)
    if isinstance(entry, dict):
        value = entry.get("label")
        return status if value is None else value
    if entry is None:
        return status
    return entry if isinstance(entry, str) else status


WEEKDAY_PLURAL = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]

PREPAID_KIND_NAMES = {"private": "private lessons", "group": "group lessons", "hitting": "paid hitting"}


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
        return f"{text.cut(a, 0, -3)}\u2013{b}"
    return f"{a}\u2013{b}"


def _paid_fate_text(r: PaidDbRow) -> str | None:
    if r["status"] == "no_show":
        return STUDENT_COPY["fateNoShow"]
    if r["status"] not in ("cancelled", "late_cancelled", "withdrawn"):
        return None
    what = STUDENT_COPY["fateRemoved"] if r["removed"] else STUDENT_COPY["fateCancelled"]
    if r["openBackCents"] > 0:
        return f"{what}, {STUDENT_COPY['fateToSend'].replace('{amount}', format_money(r['openBackCents']))}"
    if r["sentBackCents"] > 0:
        return f"{what} \u00b7 {STUDENT_COPY['fateSent']}"
    if r["cardBackCents"] > 0:
        return f"{what} \u00b7 {STUDENT_COPY['fateRefunded'].replace('{amount}', format_money(r['cardBackCents']))}"
    return what


def _ways_for(r: ComingRow | OwedRow, ways: dict[str, MarkPaidWays]) -> MarkPaidWays:
    if not r["markPaidConfirm"]:
        return {"markPaidMethods": [], "markPaidMethod": None}
    if r["bookingId"] is not None:
        found = ways.get(f"b:{r['bookingId']}")
        if found is not None:
            return found
    if "registrationId" in r and r["registrationId"] is not None:
        found = ways.get(f"r:{r['registrationId']}")
        if found is not None:
            return found
    return {"markPaidMethods": [], "markPaidMethod": None}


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


def _lesson_rows(lessons: list[StudentLesson], player_name: str) -> tuple[list[ComingLesson], list[ComingRow]]:
    coming_rows: list[ComingRow] = []
    invited_series: dict[str, list[StudentLesson]] = {}
    for lesson in lessons:
        if lesson["status"] == "invited" and lesson["weekdays"]:
            invited_series.setdefault(lesson["offeringId"] or "", []).append(lesson)
    lesson_rows: list[ComingLesson] = []
    grouped: set[str] = set()
    for lesson in lessons:
        series = invited_series.get(lesson["offeringId"] or "")
        if lesson["status"] == "invited" and series and len(series) > 1:
            if (lesson["offeringId"] or "") in grouped:
                continue
            grouped.add(lesson["offeringId"] or "")
            days = ", ".join(WEEKDAY_PLURAL[d] for d in lesson["weekdays"])
            when_text = f"{days} {time_span(lesson['startsAt'], lesson['endsAt'], lesson['timezone'])} \u00b7 {len(series)} weeks"
            lesson_rows.append({"sessionId": lesson["sessionId"], "title": lesson["title"], "whenText": when_text, "statusLabel": STUDENT_COPY["notConfirmed"]})
            coming_rows.append(
                {
                    "sessionId": lesson["sessionId"],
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
            continue
        when_text = format_session_range(lesson["startsAt"], lesson["endsAt"], lesson["timezone"])
        status_label = _label(ROSTER_STATUS_LABELS, lesson["status"])
        lesson_rows.append({"sessionId": lesson["sessionId"], "title": lesson["title"], "whenText": when_text, "statusLabel": status_label})
        auto_card = lesson["payMethod"] == "card" and lesson["cardTiming"] == "day_before" and lesson["paymentStatus"] in ("due", "charging")
        if auto_card:
            if lesson["paymentStatus"] == "charging":
                charged = INVITE_COPY["charging"]
            else:
                charged = text.fill(
                    INVITE_COPY["chargedOn"],
                    date=format_date_time(
                        lesson["startsAt"] - timedelta(hours=lesson["windowHours"]),
                        lesson["timezone"],
                        {"hour": None, "minute": None},
                    ),
                )
            coming_rows.append(
                {
                    "sessionId": lesson["sessionId"],
                    "bookingId": lesson["bookingId"],
                    "kind": lesson["kind"],
                    "title": lesson["title"],
                    "whenText": when_text,
                    "statusLabel": status_label,
                    "amountCents": 0,
                    "paymentText": charged,
                    "markPaidConfirm": None,
                }
            )
            continue
        unpaid = lesson["unpaidCents"]
        coming_rows.append(
            {
                "sessionId": lesson["sessionId"],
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
    return lesson_rows, coming_rows


def _with_gone_rows(coming_rows: list[ComingRow], lessons: list[StudentLesson], gone: list[GoneLesson]) -> list[ComingRow]:
    when_of = {lesson["bookingId"]: clock.ms(lesson["startsAt"]) for lesson in lessons}
    for g in gone:
        when_of[g["bookingId"]] = clock.ms(g["startsAt"])
    for g in gone:
        coming_rows.append(
            {
                "sessionId": g["sessionId"],
                "bookingId": g["bookingId"],
                "kind": g["kind"],
                "title": g["title"],
                "whenText": format_session_range(g["startsAt"], g["endsAt"], g["timezone"]),
                "amountCents": 0,
                "paymentText": None,
                "markPaidConfirm": None,
                "statusLabel": STUDENT_COPY["cancelledByYou"] if g["byCoach"] else text.fill(STUDENT_COPY["cancelledBy"], name=first_name(g["booker"])),
            }
        )
    coming_rows.sort(key=lambda r: when_of.get(r["bookingId"], 0))
    return coming_rows


def _owed_rows(owed_lessons: list[OwedLessonRow], owed_camps: list[OwedCampRow], player_name: str) -> list[OwedRow]:
    rows: list[OwedRow] = [
        *[
            {
                "bookingId": o["bookingId"],
                "registrationId": None,
                "title": o["title"],
                "whenText": format_session_range(o["startsAt"], o["endsAt"], o["timezone"]),
                "amountCents": o["amountCents"],
                "markPaidConfirm": mark_paid_confirm(player_name, o["amountCents"], lesson_what(o["title"], o["startsAt"], o["timezone"])),
            }
            for o in owed_lessons
            if o["amountCents"] > 0
        ],
        *[
            {
                "bookingId": None,
                "registrationId": o["registrationId"],
                "title": o["title"],
                "whenText": event_date_range(o["startDate"], o["endDate"]),
                "amountCents": o["amountCents"],
                "markPaidConfirm": mark_paid_confirm(player_name, o["amountCents"], o["title"]),
            }
            for o in owed_camps
            if o["amountCents"] > 0
        ],
    ]
    return rows


def _paid_section(paid_rows: list[PaidDbRow], fixes: dict[str, PaidFix]) -> Paid | None:
    if not paid_rows:
        return None
    return {
        "title": STUDENT_COPY["paidTitle"],
        "rows": [
            {
                "bookingId": r["bookingId"],
                "registrationId": r["registrationId"],
                "title": r["title"],
                "amountCents": r["amountCents"],
                "whenText": format_session_range(r["startsAt"], r["endsAt"], r["timezone"])
                if r["startsAt"] and r["endsAt"] and r["timezone"]
                else event_date_range(r["startDate"], r["endDate"]),
                "text": " \u00b7 ".join(
                    t
                    for t in [
                        payment_label("paid_external" if r["paymentStatus"] == "paid_external" else "paid", r["payMethod"]),
                        text.fill(STUDENT_COPY["paidWithFee"], amount=format_money(r["amountCents"]), fee=format_money(r["cardCents"] - r["amountCents"]))
                        if r["cardCents"] > r["amountCents"]
                        else format_money(r["cardCents"] or r["amountCents"]),
                        _paid_fate_text(r),
                    ]
                    if t
                ),
                "fix": fixes.get(r["bookingId"] if r["bookingId"] is not None else (r["registrationId"] if r["registrationId"] is not None else "")),
            }
            for r in paid_rows
        ],
    }


def _camp_rows(camps: list[CampDbRow]) -> list[ComingCamp]:
    rows: list[ComingCamp] = [
        {
            "eventId": c["eventId"],
            "registrationId": c["registrationId"],
            "title": c["title"],
            "dateText": event_date_range(c["startDate"], c["endDate"]),
            "statusLabel": c["status"] if REGISTRATION_STATUS_LABELS.get(c["status"]) is None else REGISTRATION_STATUS_LABELS[c["status"]],
        }
        for c in camps
    ]
    return rows


async def get_student(db: Db, provider_id: str, player_id: str) -> StudentPage:
    clients = await list_clients(db, provider_id, player_id=player_id, include_archived=True)
    if not clients:
        raise fail.not_found("Student")
    client = clients[0]
    lessons = await db.query(
        repo.STUDENT_LESSONS_SQL,
        [player_id, provider_id, clock.business_now()],
    )
    lesson_rows, coming_rows = _lesson_rows(lessons, client["playerName"])
    gone = await db.query(repo.STUDENT_GONE_SQL, [player_id, provider_id, clock.business_now()])
    coming_rows = _with_gone_rows(coming_rows, lessons, gone)
    camps = await db.query(repo.STUDENT_CAMPS_SQL, [player_id, provider_id])
    owed_lessons = await db.query(
        repo.STUDENT_OWED_LESSONS_SQL,
        [player_id, provider_id],
    )
    upcoming_cents = sum(o["amountCents"] for o in coming_rows)
    owed_camps = await db.query(
        repo.STUDENT_OWED_CAMPS_SQL,
        [player_id, provider_id],
    )
    rows = _owed_rows(owed_lessons, owed_camps, client["playerName"])
    paid_rows = await db.query(
        repo.STUDENT_PAID_SQL,
        [player_id, provider_id],
    )
    fixes = await paid_fixes(
        db,
        booking_ids=[r["bookingId"] for r in paid_rows if r["bookingId"]],
        registration_ids=[r["registrationId"] for r in paid_rows if r["registrationId"]],
    )
    ways = await mark_paid_ways(
        db,
        {
            "bookingIds": [r["bookingId"] for r in [*rows, *coming_rows] if r["bookingId"]],
            "registrationIds": [r["registrationId"] for r in rows if r["registrationId"]],
        },
    )
    paid = _paid_section(paid_rows, fixes)
    return {
        **client,
        "blocked": await pair_block_state(db, await provider_user_id(db, provider_id), client["contactUserId"]),
        "paid": paid,
        "lessons": lesson_rows,
        "camps": _camp_rows(camps),
        "campsTitle": STUDENT_COPY["campsTitle"],
        "notPaid": {"amountCents": client["owedCents"], "text": not_paid_amount(client["owedCents"]), "rows": [{**r, **_ways_for(r, ways)} for r in rows]}
        if client["owedCents"] > 0
        else None,
        "comingUp": {
            "title": student_coming_up_title(len(lessons), upcoming_cents),
            "amountCents": upcoming_cents,
            "rows": [{**r, **_ways_for(r, ways)} for r in coming_rows],
        }
        if lessons
        else None,
        "threadTarget": {"playerId": player_id},
        "history": await coach_lesson_history(db, provider_id, player_id),
        "prepaid": await student_prepaid(db, provider_id, client),
    }


def prepaid_label(kinds: list[OfferingKind], duration_minutes: int | None) -> str:
    names = [PREPAID_KIND_NAMES[k] for k in ("private", "group", "hitting") if any(presented_kind(x) == k for x in kinds)]
    joined = ", ".join(names)
    return f"{joined[:1].upper()}{joined[1:]}{f' \u00b7 {duration_minutes} min' if duration_minutes else ''}"


async def student_prepaid(db: Db, provider_id: str, client: PrepaidClient) -> Prepaid | None:
    if client["junior"] and client["status"] == "archived":
        return None
    rows: list[PrepaidDbRow] = await db.query(repo.STUDENT_PREPAID_SQL, [client["contactUserId"], provider_id, clock.business_now()])
    if not rows:
        return None
    zone_row = await maybe_one(db, repo.PROVIDER_TIMEZONE_SQL, [provider_id])
    zone = zone_row["timezone"] if zone_row else "UTC"
    lines: list[PrepaidRow] = [
        {
            "id": r["id"],
            "label": prepaid_label(r["kinds"], r["durationMinutes"]),
            "kinds": r["kinds"],
            "durationMinutes": r["durationMinutes"],
            "left": r["total"] - r["used"],
            "of": r["total"],
            "text": text.fill(STUDENT_COPY["prepaidLeft"], left=str(r["total"] - r["used"]), of=str(r["total"])),
            "useByText": text.fill(
                STUDENT_COPY["prepaidUseBy"],
                date=format_date_time(r["expiresAt"], zone, {"weekday": None, "hour": None, "minute": None, "year": "numeric"}),
            )
            if r["expiresAt"]
            else None,
            "expiresAt": r["expiresAt"],
        }
        for r in rows
    ]
    return {"title": STUDENT_COPY["prepaidTitle"], "rows": lines}
