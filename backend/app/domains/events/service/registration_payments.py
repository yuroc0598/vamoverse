from __future__ import annotations

from typing import TYPE_CHECKING, Any, Literal

from app.core import json as codec
from app.core import text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.accounts.service.first_join import record_registration_first_join
from app.domains.events.repo import registration_payments as repo
from app.domains.events.repo import sent as sent_repo
from app.domains.events.repo import spot_fees as spot_repo
from app.domains.events.service import capacity as capacity_svc
from app.domains.events.service import spot_fees as spot_fees_svc
from app.domains.events.service.events import get_event_row
from app.domains.events.service.links import registration_path
from app.domains.events.service.pairing import on_entry_closing, pair_waiting_partner
from app.domains.events.service.refunds import money_state, reconcile_registration_claim
from app.domains.events.service.registration_records import (
    add_effects,
    add_event_student,
    announce_confirmed,
    end_lost_hold,
    get_registration,
    held_invite_started,
    hold_lapsed,
    lock_registration,
    no_effects,
    notify_booker,
    notify_hosts,
    option_label,
    require_registration,
    tell_signed_up,
)
from app.domains.events.service.waitlist import promote_event_waitlist
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.service.core import request_refund
from app.domains.payments.service.direct import CLEAR_CLAIM, PAID_WITH_CLAIMED_METHOD
from app.domains.payments.service.paid_fix import check_outside_method, outside_methods, reported_way
from app.domains.payments.service.receipts import (
    cancel_open_payments,
    change_receipt_method,
    claim_key,
    fix_check,
    record_receipt,
    reverse_all_receipts,
    undo_check,
)
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.wording import CLAIMS_COPY, ORDER_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.events.types import EventRow, RegistrationRow
    from app.domains.payments.types import MarkPaidUndo, Payment
    from app.domains.settlement.types import Effects


async def _refund_lost_spot(t: Db, reg: RegistrationRow, payment: Payment, headline: str, text: str) -> Effects:
    effects = no_effects()
    await request_refund(t, payment["id"], payment["amountCents"], {"withFee": True})
    effects["refunds"].append(payment["id"])
    await notify_booker(t, reg, "event.refunded", headline, text, f"event.refunded:{payment['id']}")
    return effects


async def _refund_taken_spot(t: Db, event: EventRow, reg: RegistrationRow, payment: Payment) -> Effects:
    kept = await end_lost_hold(t, reg)
    tail = " You kept your place on the waitlist." if kept == "waitlisted" else ""
    return await _refund_lost_spot(t, reg, payment, f"Full: {event['title']}", f"The last spot was just taken, so we refunded your payment in full.{tail}")


async def on_registration_paid(t: Db, payment: Payment, quiet: bool = False) -> Effects:
    effects = no_effects()
    if not payment["registrationId"] or not await get_registration(t, payment["registrationId"]):
        return effects
    locked = await lock_registration(t, payment["registrationId"])
    event, reg = locked["event"], locked["reg"]
    label = await option_label(t, reg["optionId"])
    lapsed = hold_lapsed(reg) or await held_invite_started(t, reg)
    holding = reg["status"] in ("held", "offered") and not lapsed
    owing = reg["status"] == "confirmed" and reg["paymentStatus"] in ("due", "failed")
    if lapsed:
        stopped = await end_lost_hold(t, reg)
        if stopped != "invited":
            await promote_event_waitlist(t, event)
    fee_bill = reg["status"] == "late_cancelled" and reg["paymentStatus"] in ("due", "failed")
    if not holding and not owing and not fee_bill:
        return await _refund_lost_spot(
            t, reg, payment, f"Refunded: {event['title']}", "The spot was no longer held when your payment finished, so we refunded it in full."
        )
    if holding and not await capacity_svc.room_for_reg(t, reg):
        return await _refund_taken_spot(t, event, reg, payment)
    back = max(0, min(reg["paidCents"] + reg["paidExternalCents"] - reg["priceCents"], payment["amountCents"]))
    if back > 0:
        await request_refund(t, payment["id"], back, {"withFee": True})
        effects["refunds"].append(payment["id"])
    state = money_state(reg, reg["priceCents"], back, payment_status="due")
    await t.query(repo.ON_PAID_CANCEL_OTHERS, [reg["id"], payment["id"]])
    if fee_bill:
        await t.query(repo.ON_PAID_FEE, [reg["id"], state["paymentStatus"]])
        await t.query(sent_repo.FREEZE_BILLED_DAYS, [reg["id"]])
    else:
        await t.query(repo.ON_PAID_CONFIRM, [reg["id"], state["paymentStatus"], state["balance"] if state["balance"] > 0 else None])
        await t.query(sent_repo.FREEZE_BILLED_DAYS, [reg["id"]])
    if payment["processingFeeCents"] > 0 and not fee_bill:
        order_row = await maybe_one(t, spot_repo.REG_ORDER, [reg["id"]])
        await spot_fees_svc.maybe_freeze_spots(t, order_row["orderId"] if order_row else None, reg["id"])
    if not fee_bill:
        await add_event_student(t, event, reg["playerId"])
        await record_registration_first_join(t, reg["id"], reg["status"])
    await reconcile_registration_claim(t, reg["id"], by_card=True)
    if fee_bill:
        await notify_booker(
            t,
            reg,
            "event.paid",
            f"Paid: {event['title']}",
            f"The late fee {format_money(payment['amountCents'])} is paid. Nothing else is owed.",
            f"event.fee_paid:{payment['id']}",
        )
        return effects
    if holding:
        if not quiet:
            await announce_confirmed(t, event, reg, label)
        await pair_waiting_partner(t, reg["id"])
    else:
        await notify_hosts(
            t,
            event,
            "payment.received",
            f"{reg['playerName']} paid {format_money(payment['amountCents'])}",
            f"{event['title']}.",
            dedupe=f"payment.received:{payment['id']}",
            co_hosts_only=False,
        )
    if state["balance"] > 0 and not reg["sentAt"]:
        await notify_booker(
            t,
            reg,
            "event.balance_due",
            f"{event['title']}: {format_money(state['balance'])} left to pay",
            f"{reg['playerName']} · {label}. The price changed before your payment finished.",
            f"event.balance_due:{payment['id']}",
        )
    return effects


async def _notify_settled_outside(
    t: Db, reg: RegistrationRow, registration_id: str, receipt_id: str | None, claimed: dict[str, Any] | None, method: str | None, owed: int
) -> None:
    by_method = (method or claimed["method"]) if claimed else None
    if not (receipt_id and claimed and claimed["at"] and by_method and by_method != "card"):
        return
    coach_row = await maybe_one(t, repo.SETTLE_COACH, [reg["eventId"]])
    assert coach_row is not None
    await enqueue(
        t,
        {
            "userId": reg["bookedByUserId"],
            "kind": "payment.received",
            "title": f"Payment received: {coach_row['title']}",
            "link": registration_path(registration_id),
            "dedupeKey": text.fill("payment.got:{id}", id=receipt_id),
            "body": text.fill(
                CLAIMS_COPY["gotIt"],
                coach=first_name(coach_row["coach"]),
                amount=format_money(owed),
                method=PAY_METHOD_LABELS[by_method],
                what=f"{first_name(reg['playerName'])}’s {coach_row['title']}" if reg.get("orderId") else coach_row["title"],
            ),
        },
    )


async def settle_outside(
    t: Db,
    registration_id: str,
    how: Literal["paid", "waived"],
    method: Literal["venmo", "zelle", "cash"] | None = None,
    quiet: bool = False,
    seen_cents: int | None = None,
) -> str | None:
    locked = await lock_registration(t, registration_id)
    event, reg = locked["event"], locked["reg"]
    if reg["status"] not in ("confirmed", "late_cancelled") or reg["paymentStatus"] not in ("due", "failed"):
        raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
    if how == "paid":
        check_outside_method(event["methods"], method, reg["paymentStatus"] == "failed", reported_way(reg))
    owed = reg["balanceDueCents"] if reg["balanceDueCents"] is not None else max(0, reg["priceCents"] - reg["paidCents"] - reg["paidExternalCents"])
    if how == "paid":
        sent = max(0, (reg["sentCents"] or 0) - (reg["sentBackCents"] or 0)) if reg["sentAt"] else 0
        if 0 < sent < owed:
            payer = await maybe_one(t, repo.SETTLE_PAYER, [registration_id])
            name = first_name((payer or {}).get("name") or "")
            by = PAY_METHOD_LABELS[reg["sentMethod"]] if reg["sentMethod"] else reg["sentMethod"]
            raise fail.conflict(f"{name} reported {format_money(sent)} by {by}. Answer that first.", {"reason": "report_open", "amountCents": sent})
        if seen_cents is not None and seen_cents != owed:
            raise fail.conflict(f"The amount changed to {format_money(owed)}.", {"reason": "amount_changed", "amountCents": owed})
    before = await maybe_one(t, repo.SETTLE_SNAPSHOT, [registration_id])
    assert before is not None
    payments = await cancel_open_payments(t, "registration_id", registration_id)
    receipt_id: str | None = None
    claimed: dict[str, Any] | None = None
    if how == "paid":
        claim_at = await maybe_one(t, repo.SETTLE_CLAIM_AT, [registration_id])
        assert claim_at is not None
        receipt_id = await record_receipt(
            t,
            provider_id=reg["providerId"],
            target={"registrationId": registration_id},
            amount_cents=owed,
            method=method or claim_at["method"],
            claim_key=claim_key({"registrationId": registration_id}, claim_at["at"]) if claim_at["at"] else None,
        )
        claimed = claim_at
    undo: MarkPaidUndo | None = (
        {
            "status": before["status"],
            "paymentStatus": before["paymentStatus"],
            "payMethod": before["payMethod"],
            "sentMethod": before["sentMethod"],
            "sentAt": before["sentAt"],
            "sentCents": before["sentCents"],
            "sentBackCents": before["sentBackCents"],
            "notReceivedAt": before["notReceivedAt"],
            "balanceDueCents": before["balanceDueCents"],
            "paidExternalCents": before["paidExternalCents"],
            "receiptId": receipt_id,
            "payments": [{"id": p["id"], "status": p["status"]} for p in payments],
        }
        if how == "paid"
        else None
    )
    await t.query(
        repo.settle_update(PAID_WITH_CLAIMED_METHOD, CLEAR_CLAIM) if how == "paid" else repo.settle_waive_update(CLEAR_CLAIM),
        [registration_id, "paid_external" if how == "paid" else "waived", owed, codec.text(undo) if undo else None],
    )
    if how == "paid" and method:
        await t.query(repo.SETTLE_METHOD_UPDATE, [registration_id, method])
    if how == "paid":
        await t.query(sent_repo.FREEZE_BILLED_DAYS, [registration_id])
    if not quiet and how == "paid":
        await _notify_settled_outside(t, reg, registration_id, receipt_id, claimed, method, owed)
    return receipt_id


async def unsettle_outside(t: Db, registration_id: str) -> RegistrationRow:
    locked = await lock_registration(t, registration_id)
    reg = locked["reg"]
    row = await maybe_one(t, repo.UNSETTLE_GET, [registration_id])
    assert row is not None
    undo = await undo_check(
        t,
        "registration_id",
        {"id": registration_id, "status": reg["status"], "paymentStatus": reg["paymentStatus"], "paidExternalAt": row["paidExternalAt"], "undo": row["undo"]},
    )
    await t.query(
        repo.UNSETTLE_UPDATE,
        [
            registration_id,
            undo["paymentStatus"],
            undo["payMethod"],
            undo["sentMethod"],
            undo["sentAt"],
            undo["sentCents"],
            undo["sentBackCents"],
            undo["notReceivedAt"],
            undo["balanceDueCents"],
            undo.get("paidExternalCents") or 0,
        ],
    )
    if undo.get("sentAt") is None:
        await t.query(repo.UNSETTLE_CLEAR_BILLED, [registration_id])
    reg = await get_registration(t, registration_id)
    assert reg is not None
    return reg


async def change_registration_paid_method(t: Db, registration_id: str, method: Literal["venmo", "zelle", "cash"]) -> RegistrationRow:
    locked = await lock_registration(t, registration_id)
    event, reg = locked["event"], locked["reg"]
    await fix_check(t, "registration_id", registration_id, reg["paymentStatus"])
    if method not in outside_methods(event["methods"]):
        raise fail.bad_request("That way to pay isn’t offered here.", {"reason": "method_not_accepted"})
    await change_receipt_method(t, "registration_id", registration_id, method)
    await t.query(repo.CHANGE_METHOD_UPDATE, [registration_id, method])
    reg = await get_registration(t, registration_id)
    assert reg is not None
    return reg


async def mark_registration_not_paid(t: Db, registration_id: str) -> RegistrationRow:
    locked = await lock_registration(t, registration_id)
    reg = locked["reg"]
    await fix_check(t, "registration_id", registration_id, reg["paymentStatus"])
    reversed_count = await reverse_all_receipts(t, "registration_id", registration_id)
    await t.query(repo.NOT_PAID_UPDATE, [registration_id, reversed_count])
    reg = await get_registration(t, registration_id)
    assert reg is not None
    return reg


async def on_registration_order_paid(t: Db, order_payments: list[Payment]) -> Effects:
    effects = no_effects()
    found = [await get_registration(t, p["registrationId"], for_update=True) if p["registrationId"] else None for p in order_payments]

    def holding(r: RegistrationRow | None) -> bool:
        return r is not None and r["status"] in ("held", "offered")

    if not any(r is None or holding(r) for r in found):
        for p in order_payments:
            add_effects(effects, await on_registration_paid(t, p))
        return effects
    dropped = [r for r in found if r is not None and not holding(r) and r["status"] not in ("expired", "confirmed", "late_cancelled")]
    for r in dropped:
        p = next(x for x in order_payments if x["registrationId"] == r["id"])
        if p["amountCents"] > 0:
            await request_refund(t, p["id"], p["amountCents"], {"withFee": True})
            effects["refunds"].append(p["id"])
            name = first_name(r["playerName"])
            await notify_booker(
                t,
                r,
                "event.refunded",
                text.fill(ORDER_COPY["droppedTitle"], name=name),
                text.fill(ORDER_COPY["droppedBody"], name=name, amount=format_money(p["amountCents"] + p["processingFeeCents"])),
                f"order.dropped:{p['id']}",
            )
    dropped_ids = {r["id"] for r in dropped}
    payments = [p for p in order_payments if p["registrationId"] not in dropped_ids]
    regs = [r for r in found if r is None or r["id"] not in dropped_ids]
    if not regs:
        return effects
    if not any(r is None or (not holding(r) and r["status"] != "late_cancelled") for r in regs):
        held_regs = [r for r in regs if r is not None]
        for p in payments:
            await t.query(repo.ORDER_FEE_SHARE, [p["registrationId"], p["processingFeeCents"]])
        for p in payments:
            add_effects(effects, await on_registration_paid(t, p, True))
        event = await get_event_row(t, held_regs[0]["eventId"])
        assert event is not None
        signed = [r for r in [await require_registration(t, r["id"]) for r in held_regs] if r["status"] == "confirmed"]
        if signed:
            await tell_signed_up(t, event, signed)
        return effects
    for p in payments:
        if p["amountCents"] > 0:
            await request_refund(t, p["id"], p["amountCents"], {"withFee": True})
            effects["refunds"].append(p["id"])
    live = [r for r in regs if r is not None and holding(r)]
    await t.query(repo.ORDER_EXPIRE, [[r["id"] for r in live]])
    for r in live:
        await on_entry_closing(t, r["id"])
    first = next((r for r in regs if r is not None), None)
    if first is None:
        return effects
    event = await get_event_row(t, first["eventId"])
    assert event is not None
    await notify_booker(
        t,
        first,
        "event.refunded",
        text.fill(ORDER_COPY["refundedTitle"], title=event["title"]),
        ORDER_COPY["refundedBody"],
        f"order.refunded:{payments[0]['id']}",
    )
    await promote_event_waitlist(t, event)
    return effects
