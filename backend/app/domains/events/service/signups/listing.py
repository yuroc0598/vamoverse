from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Literal

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.domains.accounts.service import players as players_svc
from app.domains.bookings.service import owed as owed_svc
from app.domains.events.repo import signups as repo
from app.domains.events.service import events as events_svc
from app.domains.events.service import refunds as refunds_svc
from app.domains.events.service import registration_records as records_svc
from app.domains.events.service import views as views_svc
from app.domains.events.service import waitlist as waitlist_svc
from app.domains.events.types import (
    AdmitSize,
    AdmitTexts,
    AttendanceMark,
    EventDayView,
    EventRow,
    EventSpan,
    ListedRegistration,
    RegistrationActions,
    RegistrationRowView,
    RosterLookups,
    RosterSpots,
    RowPaymentFields,
)
from app.domains.payments.service import direct, paid_fix, refunds_due
from app.domains.payments.service.claim_checks import open_check_ids
from app.domains.payments.service.reminder_rule import manual_reminder_open
from app.shared import events_format as fmt
from app.shared import format as money
from app.shared import time as time_lib
from app.shared.names import first_name
from app.shared.wording import (
    ADMIT_COPY,
    EVENT_COPY,
    MARK_PAID_COPY,
    MONEY_FATE_COPY,
    REGISTRATION_STATUS_LABELS,
    TO_PAY_COPY,
)

if TYPE_CHECKING:
    from app.domains.payments.types import OutsideMethod, PaidFix, SentClaim

MANUAL_GAP_MS = 24 * 3_600_000

CLOSED_STATUSES = ("cancelled", "withdrawn", "expired", "declined")

OPEN_STATUSES = ("held", "confirmed", "offered", "waitlisted")


def wall_ms() -> int:
    return clock.ms(clock.now())


async def roster_spots(db: Db, event_id: str, option_id: str | None = None) -> RosterSpots:
    event = await events_svc.require_event_row(db, event_id)
    rows = await db.query(repo.ROSTER_SPOTS_SQL, [event_id, option_id])
    counts = rows[0] if rows else None
    capacity = event["capacity"]
    if option_id:
        o = await maybe_one(db, repo.OPTION_CAPACITY_SQL, [option_id])
        capacity = o["capacity"] if o and o["capacity"] is not None else event["capacity"]
    return {
        "taken": counts["taken"] if counts else 0,
        "invited": counts["invited"] if counts else 0,
        "waitlist": counts["waitlist"] if counts else 0,
        "capacity": capacity,
    }


def signup_payment_text(r: ListedRegistration, owed: bool, owed_cents: int) -> str | None:
    if r["status"] in CLOSED_STATUSES:
        return money.money_fate_text(
            moved_to=r["movedToLabel"] if r["status"] == "cancelled" else None,
            card_back_cents=r["cardBackCents"],
            card_fee_back_cents=r["cardFeeBackCents"],
            sent_back_cents=r["refundSentCents"],
            open_back_cents=r["refundOpenCents"],
            open_back_method=r["refundOpenMethod"],
        )
    if r["status"] != "confirmed":
        return None
    if owed:
        return None if r["sentAt"] else (money.not_paid_amount(owed_cents) if owed_cents > 0 else MONEY_FATE_COPY["notPaidYet"])
    return money.payment_label(r["paymentStatus"], r["payMethod"]) or None


def cell(value: str) -> str:
    safe = f"'{value}" if re.match(r"[=+\-@\t\r]", value) else value
    return '"' + safe.replace('"', '""') + '"' if re.search(r'["\n\r]', safe) else safe


async def list_registrations(
    db: Db,
    event: EventRow,
    *,
    filters: RowFilters | None = None,
    can_manage_money: bool,
    can_move: bool,
    can_withdraw: bool,
    can_attendance: bool,
    can_run_draw: bool | None = None,
) -> list[RegistrationRowView]:
    picked = filters or RowFilters()
    span = await events_svc.event_span(db, event["id"])
    rows = await db.query(repo.LIST_REGISTRATIONS_SQL, [event["id"], picked.option_id, event["creatorProviderId"], picked.day_id])
    marks = await db.query(repo.ATTENDANCE_MARKS_SQL, [event["id"]])
    age_date = f"{span['startDate'][:4]}-12-31" if event["kind"] == "match" and span else (span["startDate"] if span else None)
    group_count = (await db.query(repo.OPTION_COUNT_SQL, [event["id"]]))[0]["n"]
    look = await _registration_lookups(db, event, rows, can_manage_money, group_count)
    perms = RowPermissions(
        can_manage_money=can_manage_money, can_move=can_move, can_withdraw=can_withdraw, can_attendance=can_attendance, can_run_draw=can_run_draw
    )
    return [_registration_row(RowScope(event, span, r, look), marks, age_date, perms, group_count) for r in rows]


def _admittable(event: EventRow, can_manage_money: bool, r: ListedRegistration) -> bool:
    return can_manage_money and event["status"] == "published" and r["status"] == "waitlisted" and not r["drawMade"]


def _admit_texts(event: EventRow, r: ListedRegistration, size: AdmitSize | None, group_count: int) -> AdmitTexts:
    if size is None:
        return {"admitLabel": None, "admitConfirm": None}
    name = first_name(r["playerName"])
    daily = size["event"] is not None and group_count > 1
    if daily:
        assert size["event"] is not None
        count = size["event"]
    else:
        count = size["size"]
    return {
        "admitLabel": text.fill(ADMIT_COPY["button"], name=name),
        "admitConfirm": money.admit_confirm_text(
            money.AdmitConfirm(
                group=r["optionLabel"],
                capacity=size["limit"],
                taken=size["taken"],
                name=name,
                count=count,
                kids=event["audience"] == "juniors",
                daily=daily,
                payer=r["bookerName"],
                amount_cents=r["priceCents"],
                method=r["payMethod"],
                methods=[str(method) for method in event["methods"]],
            )
        ),
    }


async def blocked_bookers(db: Db, event: EventRow, viewer_id: str) -> set[str]:
    rows = await db.query(repo.BLOCKED_BOOKERS_SQL, [event["id"], viewer_id, event["creatorProviderId"]])
    return {r["id"] for r in rows}


async def _registration_lookups(db: Db, event: EventRow, rows: list[ListedRegistration], can_manage_money: bool, group_count: int) -> RosterLookups:
    sizes: dict[str, AdmitSize] = {}
    for r in rows:
        if _admittable(event, can_manage_money, r) and r["optionId"] not in sizes:
            sizes[r["optionId"]] = await waitlist_svc.admit_size(db, event, r["optionId"], set(), group_count > 1)
    fixes: dict[str, PaidFix] = await paid_fix.paid_fixes(db, registration_ids=[r["registrationId"] for r in rows]) if can_manage_money else {}
    freed_texts: dict[str, str | None] = {}
    if can_manage_money:
        waiting_in = {r["optionId"] for r in rows if r["status"] == "waitlisted"}
        for r in rows:
            if r["optionId"] not in waiting_in or r["status"] not in ("held", "confirmed", "offered"):
                continue
            full = await records_svc.get_registration(db, r["registrationId"])
            if full is not None:
                freed_texts[r["registrationId"]] = await waitlist_svc.freed_spot_text(db, event, full)
    holds = {
        h["id"]: h["until"] for h in await db.query(repo.HELD_UNTILS_SQL, [[r["registrationId"] for r in rows if r["status"] == "held"], clock.business_now()])
    }
    checks = await open_check_ids(db, [], [r["registrationId"] for r in rows])
    days = await views_svc.list_days(db, event["id"])
    live = [d for d in days if d["status"] == "scheduled"]
    option_words = await _camp_option_words(db, event, days, live) if event["kind"] == "camp" else {}
    day_labels = {r["registrationId"]: _registration_day_labels(event, r, live) for r in rows}
    return {
        "sizes": sizes,
        "fixes": fixes,
        "freed_texts": freed_texts,
        "holds": holds,
        "now_ms": wall_ms(),
        "checks": checks,
        "day_labels": day_labels,
        "option_words": option_words,
    }


def _day_head(event: EventRow, day: EventDayView) -> str:
    return time_lib.format_date_time(day["startsAt"], event["timezone"], {"weekday": None, "hour": None, "minute": None})


def _registration_day_labels(event: EventRow, r: ListedRegistration, live: list[EventDayView]) -> list[str]:
    mine = [d for d in live if not r["dayIds"] or d["id"] in r["dayIds"]]
    if event["kind"] != "camp":
        return [_day_head(event, d) for d in mine]
    counts: dict[str, int] = {}
    for d in mine:
        counts[d["date"]] = counts.get(d["date"], 0) + 1
    seen: set[str] = set()
    out = []
    for d in mine:
        if counts[d["date"]] > 1:
            clocked = fmt.short_time(d["startsAt"], event["timezone"])
            out.append(f"at {clocked}" if d["date"] in seen else f"{_day_head(event, d)} at {clocked}")
            seen.add(d["date"])
        else:
            out.append(_day_head(event, d))
    return out


async def _camp_option_words(db: Db, event: EventRow, days: list[EventDayView], live: list[EventDayView]) -> dict[str, str]:
    options = await views_svc.list_options(db, event, days)
    on = {d["id"] for d in live}
    words = {}
    for o in options:
        if o["division"]:
            continue
        covered = len([i for i in o["dayIds"] if i in on])
        if covered == 0:
            continue
        words[o["id"]] = fmt.refresh_option_label(o["label"], covered) or o["daysText"] or o["label"]
    return words


@dataclass
class RowFilters:
    option_id: str | None = None
    day_id: str | None = None


@dataclass
class RowPermissions:
    can_manage_money: bool
    can_move: bool
    can_withdraw: bool
    can_attendance: bool
    can_run_draw: bool | None


@dataclass
class RowScope:
    event: EventRow
    span: EventSpan | None
    registration: ListedRegistration
    look: RosterLookups


def _registration_row(scope: RowScope, marks: list[AttendanceMark], age_date: str | None, perms: RowPermissions, group_count: int) -> RegistrationRowView:
    event, r, look = scope.event, scope.registration, scope.look
    can_manage_money = perms.can_manage_money
    owed = r["status"] == "confirmed" and r["paymentStatus"] in ("due", "failed")
    remindable = owed and can_manage_money and manual_reminder_open(r["lastManualAt"])
    sent_claim = direct.sent_claim_of(r, look["checks"].get(r["registrationId"])) if owed else None
    opened = r["status"] == "invited" and r["waitlistedAt"] is not None
    removable = can_manage_money and (opened or r["status"] in OPEN_STATUSES or r["status"] == "withdrawn")
    attendance: dict[str, Literal["present", "absent"]] = {m["dayId"]: m["status"] for m in marks if m["registrationId"] == r["registrationId"]}
    born = players_svc.effective_birth_date(r)
    age = players_svc.display_age(r, age_date) if born and age_date else None
    balance = r["balanceDueCents"] if r["balanceDueCents"] is not None else r["priceCents"]
    agreed_at = r["waiverAgreedAt"]
    ways = paid_fix.mark_paid_ways_for(event["methods"], r["paymentStatus"] == "failed", paid_fix.reported_way(r))
    admittable = _admittable(event, can_manage_money, r)
    owed_cents = direct.unclaimed(balance, sent_claim) if owed else 0
    return {
        "registrationId": r["registrationId"],
        "playerId": r["playerId"],
        "playerName": r["playerName"],
        "junior": r["junior"],
        "age": age,
        "ageText": (text.fill(EVENT_COPY["ageOnDec31"], age=str(age), year=age_date[:4]) if event["kind"] == "match" else str(age))
        if born and age_date
        else ("–" if not born else None),
        "ratings": players_svc.player_ratings(r),
        "tier": r["tier"],
        "noPhotos": not r["photoConsent"],
        "bookerName": r["bookerName"],
        "optionId": r["optionId"],
        "optionLabel": look["option_words"].get(r["optionId"], r["optionLabel"]),
        "status": r["status"],
        **_row_payment_fields(scope, owed, sent_claim, removable, balance, ways, owed_cents, perms),
        **(_admit_texts(event, r, look["sizes"].get(r["optionId"]), group_count) if admittable else AdmitTexts(admitLabel=None, admitConfirm=None)),
        "canRemind": remindable,
        "sentClaim": sent_claim,
        "photoConsent": r["photoConsent"],
        "waiver": {
            "version": r["waiverVersion"],
            "agreedAt": agreed_at,
            "agreedByName": r["waiverName"] if r["waiverName"] is not None else "",
        }
        if r["waiverVersion"] is not None and agreed_at is not None
        else None,
        "attendance": attendance,
        "waitlistedAt": r["waitlistedAt"],
        "createdAt": r["createdAt"],
        "actions": _row_actions(r, owed=owed, remindable=remindable, removable=removable, admittable=admittable, perms=perms),
        "partnerRegistrationId": r["partnerRegistrationId"],
        "partnerName": r["partnerName"],
        "lookingForPartner": r["lookingForPartner"],
        "seed": r["seed"],
        "photoUrl": r["photoUrl"],
        "partnerPhotoUrl": r["partnerPhotoUrl"],
        "dayLabels": look["day_labels"].get(r["registrationId"], []),
    }


def _status_label(event: EventRow, r: ListedRegistration, look: RosterLookups) -> str:
    zone = event["timezone"]
    if r["registrationId"] in look["holds"]:
        return text.fill(TO_PAY_COPY["heldUntil"], time=time_lib.format_time(look["holds"][r["registrationId"]], zone).replace(" ", " "))
    if r["status"] == "invited" and r["waitlistedAt"] is None:
        return "Invited"
    if r["status"] in ("offered", "invited"):
        until = f" until {time_lib.format_date_time(r['offerUntil'], zone)}" if r["offerUntil"] is not None else ""
        return f"{REGISTRATION_STATUS_LABELS['offered']}{until}"
    return REGISTRATION_STATUS_LABELS.get(r["status"]) or r["status"]


def _row_payment_fields(
    scope: RowScope, owed: bool, sent_claim: SentClaim | None, removable: bool, balance: int, ways: list[OutsideMethod], owed_cents: int, perms: RowPermissions
) -> RowPaymentFields:
    event, r, look = scope.event, scope.registration, scope.look
    span, can_manage_money = scope.span, perms.can_manage_money
    return {
        "markPaidLabel": MARK_PAID_COPY["gotIt"] if sent_claim else MARK_PAID_COPY["button"],
        "statusLabel": _status_label(event, r, look),
        "whoText": owed_svc.who_text(r["playerName"], r["bookerName"] if r["junior"] else None),
        "paymentText": signup_payment_text(r, owed, owed_cents),
        "freedText": look["freed_texts"].get(r["registrationId"]) if removable else None,
        "paidFix": look["fixes"].get(r["registrationId"]),
        "markPaidMethods": ways,
        "markPaidMethod": next((m for m in ways if m == (r["sentMethod"] if r["sentMethod"] is not None else r["payMethod"])), None),
        "closed": r["status"] in CLOSED_STATUSES,
        "payMethod": r["payMethod"],
        "refundOptions": refunds_svc.refund_options_for(r, event, span["firstStartsAt"] if span else None) if removable else None,
        "paymentStatus": r["paymentStatus"],
        "priceCents": r["priceCents"],
        **direct.open_money(owed, owed, balance, sent_claim),
        "markPaidConfirm": (
            money.mark_paid_confirm(r["playerName"], direct.confirm_cents(balance, sent_claim), event["title"]) if can_manage_money and owed else None
        ),
        **refunds_due.refund_views(r, player_name=r["bookerName"], payee_name=event["creatorName"], time_zone=event["timezone"]),
        "lastRemindedAt": r["lastRemindedAt"],
        "remindedText": owed_svc.reminded_text(r["lastManualAt"], event["timezone"]) if owed else None,
    }


def _row_actions(r: ListedRegistration, *, owed: bool, remindable: bool, removable: bool, admittable: bool, perms: RowPermissions) -> RegistrationActions:
    can_manage_money, can_move, can_withdraw, can_attendance, can_run_draw = (
        perms.can_manage_money,
        perms.can_move,
        perms.can_withdraw,
        perms.can_attendance,
        perms.can_run_draw,
    )
    return {
        "markPaid": can_manage_money and owed,
        "waive": can_manage_money and owed,
        "remind": remindable,
        "remove": removable,
        "move": can_move and can_manage_money and r["status"] == "confirmed",
        "withdraw": can_withdraw and not can_manage_money and r["status"] in OPEN_STATUSES,
        "attendance": can_attendance and r["status"] == "confirmed",
        "message": r["playerId"] is not None,
        "pair": bool(can_run_draw)
        and r["format"] == "doubles"
        and not r["drawMade"]
        and not r["partnerRegistrationId"]
        and r["status"] in ("held", "confirmed"),
        "unpair": bool(can_run_draw) and not r["drawMade"] and bool(r["partnerRegistrationId"]),
        "refundSent": can_manage_money and r["refundOpenCents"] > 0,
        "admit": admittable,
    }
