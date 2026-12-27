from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.accounts.service.players import display_age
from app.domains.payments.repo.claim_checks import ANOTHER_SUM_BEFORE
from app.domains.payments.service.camp_day_text import camp_days_text
from app.domains.payments.service.ledger_rows import pending_row
from app.domains.payments.service.order_status import pending_groups
from app.domains.payments.service.paid_fix import mark_paid_ways, paid_fixes
from app.domains.progress.service.lessons import coach_lesson_history
from app.domains.students.repo import students as repo
from app.domains.students.service.blocks import pair_block_state, provider_user_id
from app.domains.students.service.client_list import list_clients
from app.domains.students.service.student_rows import WEEKDAY_PLURAL as WEEKDAY_PLURAL
from app.domains.students.service.student_rows import (
    camp_rows,
    lesson_rows,
    with_camp_days,
)
from app.domains.students.service.student_rows import time_span as time_span
from app.shared.events_format import event_date_range
from app.shared.format import format_money, mark_paid_confirm, not_paid_amount, payment_label, presented_kind, student_coming_up_title
from app.shared.format_lessons import OfferingKind
from app.shared.names import first_name
from app.shared.time import format_date_time, format_session_range, today_in
from app.shared.wording import MARK_PAID_COPY, STUDENT_COPY

if TYPE_CHECKING:
    from app.domains.payments.types import MarkPaidWays, PaidFix, StatusScope
    from app.domains.students.types import (
        Client,
        ComingRow,
        GoneLesson,
        OwedRow,
        Paid,
        PaidDbRow,
        Prepaid,
        PrepaidClient,
        PrepaidDbRow,
        PrepaidRow,
        StudentHeader,
        StudentLesson,
        StudentPage,
    )


PREPAID_KIND_NAMES = {"private": "private lessons", "group": "group lessons", "hitting": "paid hitting"}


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


NO_WAYS: MarkPaidWays = {"markPaidMethods": [], "markPaidMethod": None}


def _ways_for(r: ComingRow | OwedRow, ways: dict[str, MarkPaidWays]) -> MarkPaidWays:
    if not r["markPaidConfirm"]:
        return NO_WAYS
    if r["bookingId"] is not None:
        found = ways.get(f"b:{r['bookingId']}")
        if found is not None:
            return found
    if "registrationId" in r and r["registrationId"] is not None:
        found = ways.get(f"r:{r['registrationId']}")
        if found is not None:
            return found
    return NO_WAYS


def _with_gone_rows(coming_rows: list[ComingRow], lessons: list[StudentLesson], gone: list[GoneLesson]) -> list[ComingRow]:
    when_of = {lesson["bookingId"]: clock.ms(lesson["startsAt"]) for lesson in lessons}
    for g in gone:
        when_of[g["bookingId"]] = clock.ms(g["startsAt"])
    for g in gone:
        coming_rows.append(
            {
                "sessionId": g["sessionId"],
                "eventId": None,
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
    coming_rows.sort(key=lambda r: when_of.get(r["bookingId"] or "", 0))
    return coming_rows


async def _money_not_paid_rows(db: Db, provider_id: str, player_id: str, player_name: str) -> tuple[list[OwedRow], set[str]]:
    coach_user = await provider_user_id(db, provider_id)
    who = await maybe_one(db, repo.PLAYER_FAMILY_SQL, [player_id])
    family = [v for v in [who["userId"], who["guardianId"]] if v] if who else []
    booking_rows = await db.query(repo.FAMILY_BOOKING_IDS_SQL, [provider_id, family])
    registration_rows = await db.query(repo.FAMILY_REGISTRATION_IDS_SQL, [provider_id, family])
    scope: StatusScope = {"bookingIds": [r["id"] for r in booking_rows], "registrationIds": [r["id"] for r in registration_rows]}
    result = await pending_groups(db, {"userId": coach_user, "providerId": provider_id}, scope, early=True)
    reported_anew = {r["id"] for r in await db.query(ANOTHER_SUM_BEFORE, [[*scope["bookingIds"], *scope["registrationIds"]]])}
    members_of = set(family)
    rows: list[OwedRow] = []
    answered_in_money: set[str] = set()
    for g in result["groups"]:
        members = [m for m in g["members"] if m["kind"] in ("booking", "registration") and m["role"] == "receive"]
        if not members or not any(m["player"] == player_name and m["counterpartUserId"] in members_of for m in members):
            continue
        row = pending_row(g)
        lead = members[0]
        reported = g["status"]["state"] == "sent"
        told = text.fill(STUDENT_COPY["reportedState"], name=first_name(g["status"]["person"])) if reported else None
        days = lead["campDays"] or lead["billedDays"] or []
        base = row["dateText"] if lead["kind"] == "booking" else camp_days_text(days, lead["timezone"], lead["campStarts"])
        claim = lead["sentCents"] or 0 if reported else 0
        part = 0 < claim < lead["baseCents"]
        shown = claim if part else row["amountCents"]
        new_row: OwedRow = {
            "bookingId": lead["id"] if lead["kind"] == "booking" else None,
            "registrationId": lead["id"] if lead["kind"] == "registration" else None,
            "title": row["title"],
            "whenText": base,
            "amountCents": row["amountCents"],
            "markPaidConfirm": mark_paid_confirm(player_name, shown, row["title"]),
            "path": "/money" if part else f"/money/payment/{lead['kind']}/{lead['id']}",
            "reportedText": told,
            "playerName": lead["player"],
        }
        if part:
            new_row["markPaidLabel"] = MARK_PAID_COPY["gotIt"]
        if part or len(members) > 1 or lead["id"] in reported_anew:
            answered_in_money.add(lead["id"])
        rows.append(new_row)
    return rows, answered_in_money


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


async def _page_header(db: Db, provider_id: str, player_id: str, client: Client) -> StudentHeader:
    age_text = None
    if client["junior"]:
        birth = await maybe_one(db, repo.STUDENT_AGE_SQL, [player_id])
        [coach] = await db.query(repo.PROVIDER_TIMEZONE_SQL, [provider_id])
        age = display_age(birth, today_in(coach["timezone"], clock.business_now())) if birth else None
        age_text = f"Age {age}" if age is not None else None
    return {"ageText": age_text}


async def get_student(db: Db, provider_id: str, player_id: str) -> StudentPage:
    clients = await list_clients(db, provider_id, player_id=player_id, include_archived=True)
    if not clients:
        raise fail.not_found("Student")
    client = clients[0]
    lessons = await db.query(
        repo.STUDENT_LESSONS_SQL,
        [player_id, provider_id, clock.business_now()],
    )
    upcoming_rows, coming_rows = lesson_rows(lessons, client["playerName"])
    gone = await db.query(repo.STUDENT_GONE_SQL, [player_id, provider_id, clock.business_now()])
    coming_rows = _with_gone_rows(coming_rows, lessons, gone)
    camp_days = await db.query(repo.STUDENT_CAMP_DAYS_SQL, [player_id, provider_id, clock.business_now()])
    upcoming_rows, coming_rows = with_camp_days(upcoming_rows, coming_rows, camp_days, {r["sessionId"]: r["startsAt"] for r in [*lessons, *gone]})
    camps = await db.query(repo.STUDENT_CAMPS_SQL, [player_id, provider_id])
    rows, answered_in_money = await _money_not_paid_rows(db, provider_id, player_id, client["playerName"])
    upcoming_cents = sum(o["amountCents"] for o in coming_rows)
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
    coach_user = await provider_user_id(db, provider_id)
    header = await _page_header(db, provider_id, player_id, client)
    member_user = client["contactUserId"]
    member_chats = await db.query(repo.MEMBER_CHATS_SQL, [coach_user, member_user])
    addable_chats = await db.query(repo.ADDABLE_CHATS_SQL, [coach_user, member_user])
    not_paid_cents = sum(r["amountCents"] for r in rows)
    return {
        **client,
        **header,
        "groupChats": [{"threadId": c["threadId"], "title": c["title"], "kind": c["kind"]} for c in member_chats],
        "addableGroupChats": [{"threadId": c["threadId"], "title": c["title"]} for c in addable_chats],
        "blocked": await pair_block_state(db, coach_user, client["contactUserId"]),
        "paid": paid,
        "lessons": upcoming_rows,
        "camps": camp_rows(camps),
        "campsTitle": "Camps and tournaments",
        "notPaid": {
            "amountCents": not_paid_cents,
            "text": not_paid_amount(not_paid_cents) if not_paid_cents > 0 else STUDENT_COPY["reportedWaiting"],
            "rows": [{**r, **(NO_WAYS if (r["bookingId"] or r["registrationId"]) in answered_in_money else _ways_for(r, ways))} for r in rows],
        }
        if rows
        else None,
        "comingUp": {
            "title": student_coming_up_title(len(lessons), upcoming_cents),
            "amountCents": upcoming_cents,
            "rows": [{**r, **_ways_for(r, ways)} for r in coming_rows],
        }
        if lessons or camp_days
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
