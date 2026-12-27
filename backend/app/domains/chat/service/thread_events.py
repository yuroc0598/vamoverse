from __future__ import annotations

import re
from datetime import datetime
from typing import TYPE_CHECKING

from app.core import clock
from app.core import text as text_mod
from app.core.db import Db, Row
from app.core.errors import fail
from app.domains.chat.repo import thread_events as repo
from app.domains.chat.service.message_details import invite_kinds_for, invite_state_for, resolve_payment_id, resolve_update_buttons
from app.domains.chat.service.person_spans import person_spans
from app.domains.chat.service.threads import require_member
from app.shared.time import format_date_time
from app.shared.wording import CHAT_UPDATE_ACTIONS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.types import InviteKind, SpanPerson, SpanPronoun, ThreadEventRecap, ThreadEvents

KIND_NOUNS = {"private": "a private lesson", "semi_private": "a group lesson", "group": "a group lesson", "hitting": "a paid hitting lesson"}

SHORT_LABELS = {
    "booking_confirmed": "lesson booked",
    "booking_moved": "lesson moved",
    "lesson_moved": "lesson moved",
    "invite": "camp invite",
    "booking_cancelled": "lesson cancelled",
    "lesson_cancelled": "lesson cancelled",
    "payment_remind": "payment reminder",
    "payment_sent": "payment sent",
    "payment_received": "payment sent",
    "dispute": "payment not received",
    "refund": "refund sent",
    "waitlist": "waitlist update",
    "court_changed": "court changed",
    "camp_day_cancelled": "camp day cancelled",
    "camp_day_plan": "day plan posted",
    "change_request": "time change asked",
    "change_answer": "time change answered",
    "camp_cancelled": "camp cancelled",
    "change_ended": "change request ended",
    "booking_cancelled_family": "booking cancelled",
    "pack_bought": "pack bought",
    "pack_bought_cash": "pack bought for cash",
    "waitlist_left": "left the waitlist",
    "join_request": "asked to join",
    "invite_cancelled": "invite cancelled",
    "admitted": "admitted",
    "invite_declined": "invite declined",
    "cohost_invite": "co-host invite",
    "lesson_request": "lesson requested",
    "invite_reminder": "invite reminder",
    "pay_method_gone": "payment method gone",
    "camp_took_off": "taken off camp",
    "camp_signed_up": "signed up for a camp",
}


def _when_text(starts_at: datetime, time_zone: str) -> str:
    return format_date_time(starts_at, time_zone, {"minute": None})


def _short_date(starts_at: datetime, time_zone: str) -> str:
    return format_date_time(starts_at, time_zone, {"weekday": None, "hour": None, "minute": None})


def _day_labels(day_rows: list[Row]) -> list[str]:
    labels: list[str] = []
    for row in day_rows:
        if row["updateKind"] == "invite" and row["subjectType"] != "registration":
            labels.append("invite")
        elif row["updateKind"] == "invite" and row["eventKind"] == "match":
            labels.append("tournament invite")
        else:
            kind: str = row["updateKind"]
            labels.append(SHORT_LABELS.get(kind, kind))
    return labels


def _recap_people(coach_rows: list[Row], family_rows: list[Row], actor: Actor) -> tuple[list[SpanPerson], SpanPerson]:
    people: list[SpanPerson] = []
    if coach_rows:
        coach: SpanPerson = {"userId": coach_rows[0]["userId"], "name": coach_rows[0]["coach"]}
        people.append(coach)
    if family_rows:
        family: SpanPerson = {"userId": family_rows[0]["userId"], "name": family_rows[0]["family"]}
        people.append(family)
    return people, {"userId": actor["userId"], "name": actor["displayName"]}


async def _booking_recap(db: Db, actor: Actor, row: Row, viewer_tz: str, people: list[SpanPerson], viewer_person: SpanPerson) -> ThreadEventRecap | None:
    booking_rows = await db.query(repo.BOOKING_SUBJECT, [row["id"]])
    if not booking_rows:
        return None
    booking = booking_rows[0]
    noun = KIND_NOUNS.get(booking["kind"], "lesson")
    when = _when_text(booking["startsAt"], viewer_tz)
    base = CHAT_UPDATE_ACTIONS.get("booking_confirmed")
    title = (
        f"{booking['family']} booked {noun}"
        if actor["userId"] == booking["coachUserId"]
        else text_mod.fill("You booked {noun} with {coach}", noun=noun, coach=booking["coach"])
    )
    coach_view = actor["userId"] == booking["coachUserId"]
    path = f"/sessions/{booking['sessionId']}" if coach_view else f"/b/{booking['bookingId']}"
    return {
        "id": row["id"],
        "kind": "booking_confirmed",
        "title": title,
        "detail": when,
        "date": _short_date(booking["startsAt"], viewer_tz),
        "action": {"label": base["label"], "path": path} if base else None,
        "secondAction": None,
        "bookingId": booking["bookingId"],
        "registrationId": None,
        "inviteState": None,
        "personSpans": person_spans(title, people, viewer_person),
    }


async def _line_recap(
    db: Db,
    row: Row,
    viewer_tz: str,
    people: list[SpanPerson],
    viewer_person: SpanPerson,
    family_rows: list[Row],
    invite_kinds: dict[str, InviteKind],
) -> ThreadEventRecap:
    buttons = await resolve_update_buttons(db, row["updateKind"], row["subjectType"], row["subjectId"], row["id"])
    family_name = family_rows[0]["family"] if family_rows else ""
    first_word = re.split(r"\s+", text_mod.trim(family_name or ""))[0]
    they_link: list[SpanPronoun] | None = (
        [{"word": "they", "userId": family_rows[0]["userId"], "name": first_word}]
        if row["updateKind"] == "payment_sent" and row["audience"] == "coach" and family_rows
        else None
    )
    return {
        "id": row["id"],
        "kind": row["updateKind"],
        "title": row["title"],
        "detail": row["body"],
        "date": _short_date(row["createdAt"], viewer_tz),
        "action": buttons["action"],
        "secondAction": buttons["secondAction"],
        "bookingId": row["subjectId"] if row["subjectType"] == "booking" else None,
        "registrationId": row["subjectId"] if row["subjectType"] == "registration" else None,
        "inviteState": await invite_state_for(db, row["subjectType"], row["subjectId"], row["updateKind"]),
        "inviteKind": invite_kinds.get(row["id"]) if row["updateKind"] == "invite" else None,
        "personSpans": person_spans(row["body"], people, viewer_person, they_link),
        "paymentId": await resolve_payment_id(db, row["updateKind"], row["subjectType"], row["subjectId"]),
    }


async def thread_events(db: Db, actor: Actor, thread_id: str, at: datetime | None = None) -> ThreadEvents:
    rows = await db.query(repo.THREAD_ROWS, [thread_id])
    convo = rows[0] if rows else None
    if convo is None or convo["kind"] != "direct":
        raise fail.not_found("Conversation")
    await require_member(db, actor, thread_id)
    viewer_rows = await db.query(repo.VIEWER_TIMEZONE, [actor["userId"]])
    viewer_tz = viewer_rows[0]["timezone"] if viewer_rows and viewer_rows[0]["timezone"] is not None else convo["timezone"]
    ref = clock.iso(at if at is not None else clock.business_now())
    day_rows = await db.query(repo.DAY_ROWS_SQL, [thread_id, actor["userId"], ref, viewer_tz])
    labels = _day_labels(day_rows)
    coach_rows = await db.query(repo.PROVIDER_PERSON, [convo["providerId"]])
    family_rows = await db.query(repo.FAMILY_PERSON, [convo["directUserId"]]) if convo["directUserId"] else []
    people, viewer_person = _recap_people(coach_rows, family_rows, actor)
    invite_kinds = await invite_kinds_for(
        db,
        [
            {"key": row["id"], "subjectType": row["subjectType"], "subjectId": row["subjectId"]}
            for row in day_rows
            if row["updateKind"] == "invite" and row["subjectId"]
        ],
    )
    recap: list[ThreadEventRecap] = []
    for row in day_rows:
        if row["updateKind"] == "booking_confirmed":
            booked = await _booking_recap(db, actor, row, viewer_tz, people, viewer_person)
            if booked is None:
                continue
            recap.append(booked)
            continue
        recap.append(await _line_recap(db, row, viewer_tz, people, viewer_person, family_rows, invite_kinds))
    return {"todayCount": len(day_rows), "labels": labels, "recap": recap}
