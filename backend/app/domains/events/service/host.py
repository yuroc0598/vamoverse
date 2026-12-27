from __future__ import annotations

from datetime import timedelta
from typing import TYPE_CHECKING, Literal

from app.core import clock, text
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.domains.app_info.flags import report_v3_enabled
from app.domains.chat.service import camp_takeoff as chat_takeoff
from app.domains.events.repo import registration_payments as reg_pay_repo
from app.domains.events.repo import sent as sent_repo
from app.domains.events.repo import signups as signups_repo
from app.domains.events.service import moving as moving_svc
from app.domains.events.service import registration_payments as reg_pay_svc
from app.domains.events.service import registration_records as records_svc
from app.domains.events.service import sent as sent_svc
from app.domains.events.service import views as views_svc
from app.domains.events.service import waitlist as waitlist_svc
from app.domains.events.service import withdrawals as withdrawals_svc
from app.domains.events.service.perms import require_perms, with_effects
from app.domains.events.service.refunds import registration_owed
from app.domains.events.service.signups.listing import RowFilters, blocked_bookers, list_registrations, roster_spots
from app.domains.events.service.signups.records import attendance_for, mark_attendance, registrations_csv
from app.domains.payments.service import core as payments_core
from app.domains.payments.service import receipts
from app.domains.students.service import blocks as blocks_svc
from app.shared.wording import CLAIMS_COPY, MARK_PAID_COPY, PAID_FIX_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.types import (
        AdmittedSignup,
        AttendanceDay,
        AttendanceRow,
        EffectResult,
        EventRow,
        MarkedPaidSignup,
        MovedSignup,
        PaidSignup,
        RefundMarkedSent,
        RegistrationMoveTargets,
        RegistrationRowView,
        RegistrationSheet,
        RegistrationView,
        RemovedSignup,
        RemovedSignupDay,
        RosterSpots,
    )
    from app.domains.payments.types import ClaimAnswered


async def list_event_registrations(db: Db, actor: Actor, event_id: str, option_id: str | None, day_id: str | None = None) -> list[RegistrationRowView]:
    found = await require_perms(db, actor, event_id, "canViewSignups")
    if day_id is not None and not any(d["id"] == day_id for d in await views_svc.list_days(db, event_id)):
        raise fail.not_found("Day")
    rows = await list_registrations(
        db,
        found["event"],
        filters=RowFilters(option_id=option_id, day_id=day_id),
        can_manage_money=found["perms"]["canManageMoney"],
        can_move=found["perms"]["canMove"],
        can_withdraw=found["perms"]["canWithdraw"],
        can_attendance=found["perms"]["canAttendance"],
        can_run_draw=found["perms"]["canRunDraw"],
    )
    return await _without_blocked_reminders(db, found["event"], actor["userId"], rows)


async def _without_blocked_reminders(db: Db, event: EventRow, actor_id: str, rows: list[RegistrationRowView]) -> list[RegistrationRowView]:
    if not rows:
        return rows
    bookers = {b["id"]: b["booker"] for b in await db.query(signups_repo.REGISTRATION_BOOKERS_SQL, [[r["registrationId"] for r in rows]])}
    blocked = await blocked_bookers(db, event, actor_id)
    for r in rows:
        if bookers.get(r["registrationId"]) in blocked:
            r["canRemind"] = False
            r["actions"]["remind"] = False
    return rows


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
        rows = await _without_blocked_reminders(
            t,
            found["event"],
            actor["userId"],
            await list_registrations(
                t,
                found["event"],
                can_manage_money=found["perms"]["canManageMoney"],
                can_move=found["perms"]["canMove"],
                can_withdraw=found["perms"]["canWithdraw"],
                can_attendance=found["perms"]["canAttendance"],
                can_run_draw=found["perms"]["canRunDraw"],
            ),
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
    rows = await _without_blocked_reminders(
        db,
        found["event"],
        actor["userId"],
        await list_registrations(
            db,
            found["event"],
            can_manage_money=found["perms"]["canManageMoney"],
            can_move=found["perms"]["canMove"],
            can_withdraw=found["perms"]["canWithdraw"],
            can_attendance=found["perms"]["canAttendance"],
            can_run_draw=found["perms"]["canRunDraw"],
        ),
    )
    return next(r for r in rows if r["registrationId"] == registration_id)


async def remove_signup(db: Db, actor: Actor, registration_id: str, refund: Literal["full", "policy", "none"]) -> RemovedSignup:
    reg = await records_svc.require_registration(db, registration_id)
    await require_perms(db, actor, reg["eventId"], "canManageMoney")

    async def go(t: Db) -> EffectResult:
        before = await records_svc.get_registration(t, registration_id)
        day_ids = list(before["dayIds"]) if before and before["dayIds"] else []
        if not day_ids and before:
            for day in await views_svc.list_days(t, before["eventId"]):
                if day["status"] == "scheduled":
                    day_ids.append(day["id"])
        done = await withdrawals_svc.remove_registration(t, registration_id, refund, actor["userId"])
        await chat_takeoff.post_camp_took_off(t, [registration_id], day_ids)
        return {
            "result": {
                "registration": await records_svc.registration_view(t, registration_id),
                "refundedCents": done["refundedCents"],
                "message": done["message"],
            },
            "effects": done["effects"],
        }

    return await with_effects(db, go)


async def remove_signup_day(db: Db, actor: Actor, registration_id: str, day_id: str, reason: str | None) -> RemovedSignupDay:
    reg = await records_svc.require_registration(db, registration_id)
    await require_perms(db, actor, reg["eventId"], "canManageMoney")

    async def go(t: Db) -> EffectResult:
        done = await withdrawals_svc.remove_signup_day(t, registration_id, day_id, reason, actor["userId"])
        await chat_takeoff.post_camp_took_off(t, [registration_id], [day_id], reason)
        return {
            "result": {
                "registration": await records_svc.registration_view(t, registration_id),
                "dayId": done["dayId"],
                "dayLabel": done["dayLabel"],
                "shareCents": done["shareCents"],
                "refundedCents": done["refundedCents"],
                "priceAfterCents": done["priceAfterCents"],
                "remainingDays": done["remainingDays"],
                "wholeRemoved": done["wholeRemoved"],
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


async def _receive_signup(
    t: Db, provider_id: str, registration_id: str, method: Literal["cash", "venmo", "zelle"] | None, seen_cents: int | None, shown: list[str] | None
) -> tuple[ClaimAnswered, list[str]]:
    from app.domains.events.service import camp_money_lines as camp_lines
    from app.domains.payments.repo import claim_checks as claim_repo
    from app.domains.payments.service.claim_answers import answered_before, refuse_if_reported_anew, same_answer_given
    from app.domains.payments.service.claim_checks import answer_target_claim

    locked = await records_svc.lock_registration(t, registration_id)
    event, reg = locked["event"], locked["reg"]
    if await answered_before(t, provider_id, shown):
        return {"message": CLAIMS_COPY["alreadyAnswered"]}, []
    if reg["sentAt"] and await t.query(claim_repo.ASKED_BEFORE, [provider_id, None, registration_id]):
        return await answer_target_claim(t, provider_id, {"registrationId": registration_id}, True, method, seen_cents=seen_cents, shown=shown), []
    if reg["paymentStatus"] == "paid_external" and await same_answer_given(t, provider_id, method, seen_cents, registration_id=registration_id):
        return {"message": CLAIMS_COPY["alreadyAnswered"]}, []
    if reg["sentAt"]:
        await refuse_if_reported_anew(t, registration_id, seen_cents, shown)
    owed = registration_owed(reg)
    pages = await payments_core.cancel_open_checkouts(t, {"registrationId": registration_id})
    receipt_id = await reg_pay_svc.settle_outside(t, registration_id, "paid", method, seen_cents=seen_cents)
    if receipt_id:
        await camp_lines.post_received_line(t, event, [reg], reg["bookedByUserId"], owed, registration_id, receipt_id)
    return {"message": MARK_PAID_COPY["done"]}, pages


async def mark_signup_paid(
    db: Db,
    actor: Actor,
    registration_id: str,
    method: Literal["cash", "venmo", "zelle"] | None,
    seen_cents: int | None = None,
    shown: list[str] | None = None,
) -> MarkedPaidSignup:
    from app.domains.payments.repo import claim_checks as claim_repo
    from app.domains.todo.service.todo_completion import finishing_todo

    reg = await records_svc.require_registration(db, registration_id)
    await require_perms(db, actor, reg["eventId"], "canManageMoney")
    pages: list[str] = []

    async def receive() -> ClaimAnswered:
        async with tx() as t:
            answered, closed = await _receive_signup(t, reg["providerId"], registration_id, method, seen_cents, shown)
        pages.extend(closed)
        return answered

    if await db.query(claim_repo.open_target_sql("registration_id"), [registration_id, reg["providerId"]]):
        done = await finishing_todo("money.claimAnswer", actor, {"registrationId": registration_id, "got": True}, receive)
    else:
        done = await receive()
    if done["message"] != CLAIMS_COPY["alreadyAnswered"]:
        await payments_core.expire_checkouts(pages)
        await payments_core.close_checkouts(db, {"registrationId": registration_id})
    return {
        **(await records_svc.registration_view(db, registration_id)),
        "message": done["message"],
        "undoLabel": MARK_PAID_COPY["undo"],
        "undoUntil": clock.now() + timedelta(minutes=receipts.UNDO_MINUTES),
    }


async def unmark_signup_paid(db: Db, actor: Actor, registration_id: str) -> PaidSignup:
    reg = await records_svc.require_registration(db, registration_id)
    await require_perms(db, actor, reg["eventId"], "canManageMoney")
    async with tx() as t:
        row = await maybe_one(t, reg_pay_repo.UNSETTLE_GET, [registration_id])
        at = row["paidExternalAt"] if row else None
        await reg_pay_svc.unsettle_outside(t, registration_id)
        order_row = await maybe_one(t, signups_repo.REGISTRATION_ORDER_ID_SQL, [registration_id])
        if order_row and order_row["orderId"] and at is not None:
            for sib in await t.query(sent_repo.ORDER_REG_IDS, [order_row["orderId"]]):
                if sib["id"] == registration_id:
                    continue
                srow = await maybe_one(t, reg_pay_repo.UNSETTLE_GET, [sib["id"]])
                if srow is not None and srow["paidExternalAt"] == at:
                    await reg_pay_svc.unsettle_outside(t, sib["id"])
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
