from __future__ import annotations

import re
from typing import TYPE_CHECKING, Literal

from app.core import clock, numbers, text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.bookings.service import owed as owed_svc
from app.domains.events.repo import signups as repo
from app.domains.events.service import links as links_svc
from app.domains.events.service import registration_records as records_svc
from app.domains.events.service import views as views_svc
from app.domains.payments.service import direct, paid_fix
from app.shared import format as money
from app.shared import time as time_lib
from app.shared.wording import (
    MARK_PAID_COPY,
    PAY_METHOD_LABELS,
    REGISTRATION_STATUS_LABELS,
)

if TYPE_CHECKING:
    from app.core.bodies import PastMonth
    from app.domains.accounts.types import Actor
    from app.domains.events.types import AttendanceDay, AttendanceRow, EventRow, MineRow, OwedRegistration, RegistrationAccess, RegistrationSheet
    from app.domains.payments.types import ClaimColumns

from app.domains.events.service.signups.listing import cell, list_registrations
from app.domains.payments.service.reminder_rule import manual_reminder_open


async def registrations_csv(db: Db, event: EventRow) -> RegistrationSheet:
    rows = await list_registrations(db, event, can_manage_money=False, can_move=False, can_withdraw=False, can_attendance=False)
    days = await views_svc.list_days(db, event["id"])
    header = [
        "Name",
        "Age",
        "Rating or level",
        "Option",
        "Status",
        "Paid?",
        "Price",
        "No photos",
        "Waiver version",
        "Waiver agreed",
        *[d["date"] for d in days],
    ]
    lines = [",".join(cell(h) for h in header)]
    for r in rows:
        level = " / ".join(f"{x['system'].upper()} {x['value']}" for x in r["ratings"]) if r["ratings"] else (r["tier"] or "")
        lines.append(
            ",".join(
                [
                    cell(r["playerName"]),
                    str(r["age"]) if r["age"] is not None else "",
                    cell(level),
                    cell(r["optionLabel"]),
                    cell(REGISTRATION_STATUS_LABELS.get(r["status"], r["status"])),
                    cell(money.payment_label(r["paymentStatus"], r["payMethod"]) or ""),
                    numbers.to_fixed(r["priceCents"] / 100, 2),
                    "Yes" if r["noPhotos"] else "",
                    str(r["waiver"]["version"]) if r["waiver"] else "",
                    str(time_lib.zoned_parts(r["waiver"]["agreedAt"], event["timezone"])["date"]) if r["waiver"] else "",
                    *["Present" if r["attendance"].get(d["id"]) == "present" else ("Absent" if r["attendance"].get(d["id"]) == "absent" else "") for d in days],
                ]
            )
        )
    slug = text.cut(re.sub(r"^-|-$", "", re.sub(r"[^a-z0-9]+", "-", event["title"].lower(), flags=re.ASCII)), 0, 40) or "event"
    return {"filename": f"{slug}-signups.csv", "csv": "\r\n".join(lines) + "\r\n"}


async def attendance_for(db: Db, event: EventRow, day_id: str) -> AttendanceDay:
    day = next((d for d in await views_svc.list_days(db, event["id"]) if d["id"] == day_id), None)
    if day is None:
        raise fail.not_found("Day")
    rows = await db.query(repo.ATTENDANCE_FOR_SQL, [event["id"], day_id, event["creatorProviderId"]])
    return {"day": day, "rows": rows, "timezone": event["timezone"]}


async def mark_attendance(
    db: Db, event: EventRow, registration_id: str, day_id: str, status: Literal["present", "absent"] | None, by_user_id: str
) -> AttendanceRow:
    reg = await records_svc.get_registration(db, registration_id)
    if reg is None or reg["eventId"] != event["id"]:
        raise fail.not_found("Sign-up")
    if day_id not in reg["dayIds"]:
        raise fail.bad_request("That sign-up doesn’t cover this day.", {"reason": "not_allowed"})
    if reg["status"] != "confirmed":
        raise fail.conflict("Only signed-up players can be marked.", {"reason": "not_allowed"})
    if status is None:
        await db.query(repo.CLEAR_ATTENDANCE_SQL, [registration_id, day_id])
    else:
        await db.query(repo.MARK_ATTENDANCE_SQL, [registration_id, day_id, status, by_user_id])
    return next(r for r in (await attendance_for(db, event, day_id))["rows"] if r["registrationId"] == registration_id)


async def registration_access(db: Db, actor: Actor, registration_id: str, token: str | None = None) -> RegistrationAccess:
    reg = await records_svc.get_registration(db, registration_id)
    if reg is None:
        raise fail.not_found("Sign-up")
    if reg["bookedByUserId"] == actor["userId"]:
        return "owner"
    if reg["playerId"] and await maybe_one(db, repo.MANAGED_PLAYER_SQL, [reg["playerId"], actor["userId"]]):
        return "owner"
    if await maybe_one(db, repo.HOST_ROW_SQL, [reg["eventId"], actor["userId"]]):
        return "host"
    if links_svc.verify_registration_token(registration_id, token):
        raise fail.forbidden("This sign-up belongs to another account. Sign in with the account it was made with.", {"reason": "booking_other_account"})
    raise fail.not_found("Sign-up")


async def my_registrations(db: Db, actor: Actor, scope: Literal["upcoming", "past"], from_: str | None = None, to: str | None = None) -> list[MineRow]:
    if scope == "past" and from_ and to and from_ > to:
        raise fail.bad_request("The first day is after the last day.", {"reason": "range_reversed"})
    rows = await db.query(repo.MY_REGISTRATIONS_SQL, [actor["userId"]])
    now = clock.ms(clock.business_now())
    picked = [
        r
        for r in rows
        if (scope == "upcoming") == (clock.ms(r["lastEndsAt"]) > now and r["status"] in ("held", "confirmed", "waitlisted", "offered", "invited"))
    ]
    if scope != "past" or (from_ is None and to is None):
        return picked
    return [r for r in picked if (from_ is None or _first_day(r) >= from_) and (to is None or _first_day(r) <= to)]


def _first_day(r: MineRow) -> str:
    at = r["firstStartsAt"] or r["lastEndsAt"]
    return str(time_lib.zoned_parts(at, r["timezone"])["date"])


async def reg_past_months(db: Db, actor: Actor) -> list[PastMonth]:
    rows = await my_registrations(db, actor, "past")
    counts: dict[tuple[int, int], int] = {}
    for r in rows:
        year, month = (int(part) for part in _first_day(r).split("-", 2)[:2])
        counts[(year, month)] = counts.get((year, month), 0) + 1
    return [{"year": year, "month": month, "count": counts[(year, month)]} for year, month in sorted(counts, reverse=True)]


async def list_owed_registrations(db: Db, provider_id: str) -> list[OwedRegistration]:
    rows = await db.query(repo.LIST_OWED_SQL, [provider_id])
    out = []
    for r in rows:
        claim: ClaimColumns = {
            "sentMethod": r["sentMethod"],
            "sentAt": r["sentAt"],
            "sentCents": r["sentCents"],
            "sentBackCents": r["sentBackCents"],
            "notReceivedAt": r["notReceivedAt"],
        }
        sent_claim = direct.sent_claim_of(claim)
        amount = direct.unclaimed(r["amountCents"], sent_claim)
        ways = paid_fix.mark_paid_ways_for(r["methods"], r["paymentStatus"] == "failed", paid_fix.reported_way(r))
        out.append(
            {
                "markPaidLabel": MARK_PAID_COPY["gotIt"] if sent_claim else MARK_PAID_COPY["button"],
                "registrationId": r["registrationId"],
                "eventId": r["eventId"],
                "playerName": r["playerName"],
                "whoText": owed_svc.who_text(r["playerName"], r["payerName"]),
                "markPaidConfirm": money.mark_paid_confirm(r["playerName"], direct.confirm_cents(r["amountCents"], sent_claim), r["eventTitle"]),
                "payMethod": r["payMethod"],
                "methodText": PAY_METHOD_LABELS[r["payMethod"]] if r["payMethod"] else None,
                "markPaidMethods": ways,
                "markPaidMethod": next((m for m in ways if m == (r["sentMethod"] if r["sentMethod"] is not None else r["payMethod"])), None),
                "eventTitle": r["eventTitle"],
                "firstDay": r["firstDay"],
                "amountCents": amount,
                "lastRemindedAt": r["lastRemindedAt"],
                "remindedText": owed_svc.reminded_text(r["lastManualAt"], r["timezone"]),
                "remindersSent": r["remindersSent"],
                "canRemind": manual_reminder_open(r["lastManualAt"]),
                "sentClaim": sent_claim,
                "actions": {"markPaid": True},
            }
        )
    return out
