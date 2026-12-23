from __future__ import annotations

from datetime import timedelta
from typing import TYPE_CHECKING, Literal

from app.core import clock, text
from app.core.db import Db, tx
from app.domains.app_info.flags import report_v3_enabled
from app.domains.events.service import moving as moving_svc
from app.domains.events.service import registration_payments as reg_pay_svc
from app.domains.events.service import registration_records as records_svc
from app.domains.events.service import sent as sent_svc
from app.domains.events.service import waitlist as waitlist_svc
from app.domains.events.service import withdrawals as withdrawals_svc
from app.domains.events.service.perms import require_perms, with_effects
from app.domains.events.service.signups.listing import list_registrations, roster_spots
from app.domains.events.service.signups.records import attendance_for, mark_attendance, registrations_csv
from app.domains.payments.service import core as payments_core
from app.domains.payments.service import receipts
from app.domains.students.service import blocks as blocks_svc
from app.shared.wording import MARK_PAID_COPY, PAID_FIX_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.types import (
        AdmittedSignup,
        AttendanceDay,
        AttendanceRow,
        EffectResult,
        MarkedPaidSignup,
        MovedSignup,
        PaidSignup,
        RefundMarkedSent,
        RegistrationMoveTargets,
        RegistrationRowView,
        RegistrationSheet,
        RegistrationView,
        RemovedSignup,
        RosterSpots,
    )


async def list_event_registrations(db: Db, actor: Actor, event_id: str, option_id: str | None) -> list[RegistrationRowView]:
    found = await require_perms(db, actor, event_id, "canViewSignups")
    return await list_registrations(
        db,
        found["event"],
        option_id=option_id,
        can_manage_money=found["perms"]["canManageMoney"],
        can_move=found["perms"]["canMove"],
        can_withdraw=found["perms"]["canWithdraw"],
        can_attendance=found["perms"]["canAttendance"],
        can_run_draw=found["perms"]["canRunDraw"],
    )


async def summarize_roster(db: Db, actor: Actor, event_id: str, option_id: str | None) -> RosterSpots:
    await require_perms(db, actor, event_id, "canViewSignups")
    return await roster_spots(db, event_id, option_id)


async def export_registrations_csv(db: Db, actor: Actor, event_id: str) -> RegistrationSheet:
    found = await require_perms(db, actor, event_id, "canExport")
    out = await registrations_csv(db, found["event"])
    return {"filename": out["filename"], "csv": out["csv"]}


async def read_attendance(db: Db, actor: Actor, event_id: str, day_id: str) -> AttendanceDay:
    found = await require_perms(db, actor, event_id, "canAttendance")
    out = await attendance_for(db, found["event"], day_id)
    return {"day": out["day"], "rows": out["rows"], "timezone": out["timezone"]}


async def save_attendance(db: Db, actor: Actor, registration_id: str, day_id: str, status: Literal["present", "absent"] | None) -> AttendanceRow:
    reg = await records_svc.require_registration(db, registration_id)
    found = await require_perms(db, actor, reg["eventId"], "canAttendance")
    return await mark_attendance(db, found["event"], registration_id, day_id, status, actor["userId"])


async def list_move_targets(db: Db, actor: Actor, registration_id: str) -> RegistrationMoveTargets:
    reg = await records_svc.require_registration(db, registration_id)
    found = await require_perms(db, actor, reg["eventId"], "canMove")
    return {"targets": await moving_svc.move_targets(db, found["event"], reg, found["perms"]["canManageMoney"])}


async def move_signup(db: Db, actor: Actor, registration_id: str, to_option_id: str, refund: Literal["full", "policy", "none"] | None) -> MovedSignup:
    reg = await records_svc.require_registration(db, registration_id)
    found = await require_perms(db, actor, reg["eventId"], "canMove")

    async def go(t: Db) -> EffectResult:
        moved = await moving_svc.move_registration(t, registration_id, to_option_id, found["perms"]["canManageMoney"], actor["userId"], refund)
        rows = await list_registrations(
            t,
            found["event"],
            can_manage_money=found["perms"]["canManageMoney"],
            can_move=found["perms"]["canMove"],
            can_withdraw=found["perms"]["canWithdraw"],
            can_attendance=found["perms"]["canAttendance"],
            can_run_draw=found["perms"]["canRunDraw"],
        )
        current = next(r for r in rows if r["registrationId"] == moved["registrationId"])
        return {
            "result": {"registration": current, "refundedCents": moved["refundedCents"], "summary": moved["summary"], "message": moved["summary"]},
            "effects": moved["effects"],
        }

    return await with_effects(db, go)


async def withdraw_signup(db: Db, actor: Actor, registration_id: str, reason: str | None) -> RegistrationRowView:
    reg = await records_svc.require_registration(db, registration_id)
    found = await require_perms(db, actor, reg["eventId"], "canWithdraw")

    async def go(t: Db) -> list[str]:
        pages = await payments_core.cancel_open_checkouts(t, {"registrationId": registration_id})
        await withdrawals_svc.withdraw_registration(t, registration_id, actor["userId"], reason)
        return pages

    async with tx() as t:
        pages = await go(t)
    await payments_core.expire_checkouts(pages)
    rows = await list_registrations(
        db,
        found["event"],
        can_manage_money=found["perms"]["canManageMoney"],
        can_move=found["perms"]["canMove"],
        can_withdraw=found["perms"]["canWithdraw"],
        can_attendance=found["perms"]["canAttendance"],
        can_run_draw=found["perms"]["canRunDraw"],
    )
    return next(r for r in rows if r["registrationId"] == registration_id)


async def remove_signup(db: Db, actor: Actor, registration_id: str, refund: Literal["full", "policy", "none"]) -> RemovedSignup:
    reg = await records_svc.require_registration(db, registration_id)
    await require_perms(db, actor, reg["eventId"], "canManageMoney")

    async def go(t: Db) -> EffectResult:
        done = await withdrawals_svc.remove_registration(t, registration_id, refund, actor["userId"])
        return {
            "result": {
                "registration": await records_svc.registration_view(t, registration_id),
                "refundedCents": done["refundedCents"],
                "message": done["message"],
            },
            "effects": done["effects"],
        }

    return await with_effects(db, go)


async def admit_signup(db: Db, actor: Actor, registration_id: str) -> AdmittedSignup:
    reg = await records_svc.require_registration(db, registration_id)
    await require_perms(db, actor, reg["eventId"], "canEditEvent")
    if report_v3_enabled():
        await blocks_svc.require_pair_bookable(db, actor["userId"], reg["bookedByUserId"], reg["playerName"])
    async with tx() as t:
        return await waitlist_svc.admit_registration(t, registration_id)


async def mark_signup_paid(db: Db, actor: Actor, registration_id: str, method: Literal["cash", "venmo", "zelle"] | None) -> MarkedPaidSignup:
    reg = await records_svc.require_registration(db, registration_id)
    await require_perms(db, actor, reg["eventId"], "canManageMoney")

    async def go(t: Db) -> list[str]:
        pages = await payments_core.cancel_open_checkouts(t, {"registrationId": registration_id})
        await reg_pay_svc.settle_outside(t, registration_id, "paid", method)
        return pages

    async with tx() as t:
        pages = await go(t)
    await payments_core.expire_checkouts(pages)
    await payments_core.close_checkouts(db, {"registrationId": registration_id})
    return {
        **(await records_svc.registration_view(db, registration_id)),
        "message": MARK_PAID_COPY["done"],
        "undoLabel": MARK_PAID_COPY["undo"],
        "undoUntil": clock.now() + timedelta(minutes=receipts.UNDO_MINUTES),
    }


async def unmark_signup_paid(db: Db, actor: Actor, registration_id: str) -> PaidSignup:
    reg = await records_svc.require_registration(db, registration_id)
    await require_perms(db, actor, reg["eventId"], "canManageMoney")
    async with tx() as t:
        await reg_pay_svc.unsettle_outside(t, registration_id)
    return {**(await records_svc.registration_view(db, registration_id)), "message": MARK_PAID_COPY["undone"]}


async def change_signup_paid_method(db: Db, actor: Actor, registration_id: str, method: Literal["cash", "venmo", "zelle"]) -> PaidSignup:
    reg = await records_svc.require_registration(db, registration_id)
    await require_perms(db, actor, reg["eventId"], "canManageMoney")
    async with tx() as t:
        await reg_pay_svc.change_registration_paid_method(t, registration_id, method)
    return {
        **(await records_svc.registration_view(db, registration_id)),
        "message": text.fill(PAID_FIX_COPY["changed"], method=PAY_METHOD_LABELS[method]),
    }


async def mark_signup_not_paid(db: Db, actor: Actor, registration_id: str) -> PaidSignup:
    reg = await records_svc.require_registration(db, registration_id)
    await require_perms(db, actor, reg["eventId"], "canManageMoney")
    async with tx() as t:
        await reg_pay_svc.mark_registration_not_paid(t, registration_id)
    return {**(await records_svc.registration_view(db, registration_id)), "message": PAID_FIX_COPY["markedNotPaid"]}


async def mark_refund_sent(db: Db, actor: Actor, registration_id: str, refund_id: str | None) -> RefundMarkedSent:
    reg = await records_svc.require_registration(db, registration_id)
    await require_perms(db, actor, reg["eventId"], "canManageMoney")
    async with tx() as t:
        sent = await sent_svc.registration_refund_sent(t, registration_id, actor["userId"], refund_id)
    return {"sent": sent}


async def waive_signup_balance(db: Db, actor: Actor, registration_id: str) -> RegistrationView:
    reg = await records_svc.require_registration(db, registration_id)
    await require_perms(db, actor, reg["eventId"], "canManageMoney")
    async with tx() as t:
        await reg_pay_svc.settle_outside(t, registration_id, "waived")
    return await records_svc.registration_view(db, registration_id)
