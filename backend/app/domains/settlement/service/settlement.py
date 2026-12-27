from __future__ import annotations

from collections.abc import Callable, Coroutine
from importlib import import_module
from typing import TYPE_CHECKING, Any, Literal

from app.core.activity.payments import record_charge, record_processor_event
from app.core.db import Db, maybe_one, tx
from app.core.isolate import for_each_isolated
from app.core.log import logger
from app.domains.accounts.service.guardians import mark_guardian_verified
from app.domains.bookings.service.checkout_quote import current_quote_for as booking_quote_for
from app.domains.bookings.service.paid import on_booking_order_paid, on_booking_paid
from app.domains.bookings.service.records import lock_session
from app.domains.bookings.service.settling import charge_day_before, on_charge_result
from app.domains.events.service.checkout_quote import current_quote_for as registration_quote_for
from app.domains.events.service.checkout_quote import move_roomless_out as registration_room_gate
from app.domains.events.service.registration_payments import on_registration_order_paid, on_registration_paid
from app.domains.notifications.service.outbox import enqueue
from app.domains.packages.service.checkout_quote import current_quote_for as purchase_quote_for
from app.domains.packages.service.packages import activate_purchase
from app.domains.payments.repo import core as core_repo
from app.domains.payments.repo.direct import CLEAR_CLAIM
from app.domains.payments.service.core import (
    charge_pending_off_session,
    execute_refunds,
    expire_checkouts,
    get_payment,
    lock_target_first,
    record_refund,
    refund_late_charge,
    save_card,
    split_refunded_total,
)
from app.domains.payments.service.processor import get_processor
from app.domains.payments.service.purposes import freeze_payment_purpose
from app.domains.payments.service.quote_core import build_money_quote, verify_checkout_quote
from app.domains.settlement.repo import settlement as repo
from app.domains.settlement.service.settle_block import refuse_blocked_checkout, still_open
from app.domains.students.service.block_reviews import booking_settlement_held
from app.shared.format_money import format_money

if TYPE_CHECKING:
    from app.domains.payments.service.quote_core import MoneyQuoteInputs
    from app.domains.payments.types import Card, ChargeOutcome, ChargeResult, Payment, ProcessorEvent
    from app.domains.settlement.types import CheckoutRecovery, Effects, PaymentJobCounts, StaleCheckout

CurrentQuoteFor = Callable[[Db, str], Coroutine[Any, Any, "MoneyQuoteInputs | None"]]


async def default_quote_for(t: Db, lead_id: str) -> MoneyQuoteInputs | None:
    lead = await get_payment(t, lead_id)
    if lead is None:
        return None
    if lead.get("bookingId"):
        return await booking_quote_for(t, lead_id)
    if lead.get("registrationId"):
        return await registration_quote_for(t, lead_id)
    if lead.get("packagePurchaseId"):
        return await purchase_quote_for(t, lead_id)
    return None


STALE_CHECKOUT_HOURS, STALE_CHECKOUT_BATCH = 24, 100


async def run_effects(db: Db, effects: Effects) -> None:
    try:
        if effects["refunds"]:
            await execute_refunds(db, effects["refunds"])
        if effects["charges"]:
            await process_charges(db, effects["charges"])
    except Exception as error:
        logger.error("payments.effects_failed", {"error": error, "effects": effects})
    day_before = effects.get("dayBeforeBookingIds")
    if day_before:
        try:
            charged = await charge_day_before(db, list(dict.fromkeys(day_before)))
            await for_each_isolated(
                charged["charges"], "payments.weekly_charge_failed", lambda charge_id: charge_id, lambda charge_id: process_charges(db, [charge_id])
            )
        except Exception as error:
            logger.error("payments.weekly_charges_failed", {"error": error})
    if checkouts := effects.get("checkouts"):
        await expire_checkouts(checkouts)
    if undecided := effects.get("undecidedMoves"):
        await run_effects(db, await import_module("app.domains.bookings.service.move_cancel").decide_undecided(undecided))


async def process_charges(db: Db, payment_ids: list[str] | None = None) -> int:
    outcomes: list[ChargeOutcome] = []

    async def on_outcome(t: Db, payment: Payment, result: ChargeResult) -> None:
        await apply_charge_outcome(t, payment, bool(result.get("ok")), result.get("message") if not result.get("ok") else None)
        outcomes.append({"payment": payment, "ok": bool(result.get("ok"))})

    settled = await charge_pending_off_session(db, on_outcome, payment_ids)
    for outcome in outcomes:
        record_charge(dict(outcome["payment"]), outcome["ok"])
    return settled


async def apply_charge_outcome(t: Db, payment: Payment, ok: bool, message: str | None) -> None:
    await on_charge_result(t, payment, ok, message)
    if ok:
        await mark_guardian_verified(t, payment["payerUserId"], payment["id"])


async def run_payment_jobs(db: Db) -> PaymentJobCounts:
    return {"refunds": await execute_refunds(db), "charges": await process_charges(db)}


async def recover_stale_checkouts(db: Db) -> CheckoutRecovery:
    stale = await db.query(repo.STALE_CHECKOUTS, [STALE_CHECKOUT_HOURS, STALE_CHECKOUT_BATCH])
    processor = await get_processor()
    source: Literal["stripe", "dev"] = "dev" if processor.name == "dev" else "stripe"
    tally: CheckoutRecovery = {"checked": len(stale), "expired": 0, "completed": 0, "kept": 0, "failed": 0}

    async def check(row: StaleCheckout) -> None:
        lead_id = row["leadId"]
        session_id = row["sessionId"]
        found = await processor.lookup_checkout(session_id, lead_id)
        if found.get("state") == "expired":
            await apply_processor_event(db, f"recover_checkout:{session_id}:expired", {"type": "checkout.expired", "paymentId": lead_id}, source)
            tally["expired"] += 1
        elif found.get("state") == "completed":
            await apply_processor_event(
                db,
                f"recover_checkout:{session_id}:completed",
                {"type": "checkout.completed", "paymentId": lead_id, "paymentIntentId": found.get("paymentIntentId"), "card": found.get("card")},
                source,
            )
            tally["completed"] += 1
        else:
            tally["kept"] += 1

    tally["failed"] = await for_each_isolated(stale, "payments.recover_checkout_failed", lambda c: c["sessionId"], check)
    return tally


async def _verify_checkout(
    t: Db, payments: list[Payment], payment_intent_id: str | None, current_quote_for: CurrentQuoteFor | None, lead_id: str, session_id: str | None = None
) -> bool:
    if await refuse_blocked_checkout(t, payments, payment_intent_id, current_quote_for, lead_id):
        return False
    quoted = [p for p in payments if p.get("quoteVersion")]
    if not payment_intent_id:
        return True
    if not quoted:
        await (await get_processor()).release_payment(payment_intent_id, lead_id)
        await t.query(core_repo.QUOTE_RELEASE, [[p["id"] for p in payments], {"ok": False, "reason": "unverifiable", "current": None}])
        return False
    if quoted[0].get("quoteOutcome"):
        interim = quoted[0]["quoteOutcome"] or {}
        if not (
            interim.get("ok") is False
            and interim.get("reason") == "version_changed"
            and quoted[0]["status"] == "pending"
            and session_id
            and session_id == quoted[0].get("checkoutSessionId")
        ):
            return False
    if session_id:
        lead = await get_payment(t, lead_id)
        if lead is not None and lead.get("checkoutSessionId") and lead["checkoutSessionId"] != session_id:
            logger.warn("settle.superseded_session", {"paymentId": lead_id, "sessionId": session_id})
            await (await get_processor()).release_payment(payment_intent_id, lead_id)
            live = await current_quote_for(t, lead_id) if current_quote_for else None
            await t.query(
                core_repo.QUOTE_OUTCOME, [[lead_id], {"ok": False, "reason": "version_changed", "current": build_money_quote(live) if live else None}]
            )
            return False
    ids = [p["id"] for p in quoted]
    live = await current_quote_for(t, lead_id) if current_quote_for else None
    if live is None:
        await (await get_processor()).release_payment(payment_intent_id, lead_id)
        await t.query(core_repo.QUOTE_RELEASE, [ids, {"ok": False, "reason": "unverifiable", "current": None}])
        return False
    if (gate_reason := await registration_room_gate(t, live)) is not None:
        await (await get_processor()).release_payment(payment_intent_id, lead_id)
        await t.query(core_repo.QUOTE_RELEASE, [ids, {"ok": False, "reason": gate_reason, "current": build_money_quote(live)}])
        return False
    check = verify_checkout_quote(quoted[0]["quoteVersion"], quoted[0]["quoteSnapshot"], live)
    if check["ok"]:
        await (await get_processor()).capture_payment(payment_intent_id, lead_id)
        await t.query(core_repo.QUOTE_OUTCOME, [ids, {"ok": True, "reason": None}])
        return True
    await (await get_processor()).release_payment(payment_intent_id, lead_id)
    await t.query(core_repo.QUOTE_RELEASE, [ids, {"ok": False, "reason": check["reason"], "current": check["current"]}])
    return False


async def settle_checkout(
    t: Db,
    payment_id: str,
    payment_intent_id: str | None,
    card: Card | None,
    current_quote_for: CurrentQuoteFor | None = None,
    session_id: str | None = None,
) -> Effects | None:
    group = await t.query(repo.SETTLE_GROUP, [payment_id])
    if len(group) > 1:
        return await settle_order_checkout(t, [g["id"] for g in group], payment_intent_id, card, current_quote_for, payment_id, session_id)
    target = await maybe_one(t, repo.SETTLE_TARGET, [payment_id])
    if target is not None and target.get("sessionId"):
        await lock_session(t, target["sessionId"])
    if target is not None and target.get("eventId"):
        await t.query(repo.LOCK_EVENT_ROW, [target["eventId"]])
    payment = await get_payment(t, payment_id, for_update=True)
    if payment is None or not await still_open(t, [payment], card):
        return None
    if payment["purpose"] in ("booking", "late_cancel_fee", "no_show_fee") and payment["bookingId"] and await booking_settlement_held(t, payment["bookingId"]):
        if payment_intent_id:
            await t.query(repo.SETTLE_INTENT_SAVE, [payment_id, payment_intent_id])
        if card:
            await save_card(t, payment["payerUserId"], card)
        return None
    if not await _verify_checkout(t, [payment], payment_intent_id, current_quote_for, payment_id, session_id):
        return None
    await t.query(repo.SETTLE_SUCCEEDED, [payment_id, payment_intent_id])
    await freeze_payment_purpose(t, payment_id=payment_id)
    if card:
        await save_card(t, payment["payerUserId"], card)
    if payment["amountCents"] > 0:
        await mark_guardian_verified(t, payment["payerUserId"], payment["id"])
    if payment["purpose"] in ("booking", "late_cancel_fee", "no_show_fee"):
        return await on_booking_paid(t, payment, "paid")
    if payment["purpose"] == "card_setup":
        return await on_booking_paid(t, payment, "card_saved")
    if payment["purpose"] == "event":
        return await on_registration_paid(t, payment)
    if payment["purpose"] == "package":
        if payment["packagePurchaseId"]:
            await activate_purchase(t, payment["packagePurchaseId"])
        await enqueue(
            t,
            {
                "userId": payment["payerUserId"],
                "kind": "package.purchased",
                "title": "Package ready",
                "body": f"Your {format_money(payment['amountCents'])} package is active; credits apply automatically when you book.",
                "link": "/today",
            },
        )
        return None
    return None


async def expire_checkout(db: Db, payment_id: str) -> None:
    await db.query(repo.EXPIRE_PAYMENTS, [payment_id])


async def settle_order_checkout(
    t: Db,
    ids: list[str],
    payment_intent_id: str | None,
    card: Card | None,
    current_quote_for: CurrentQuoteFor | None = None,
    lead_id: str | None = None,
    session_id: str | None = None,
) -> Effects | None:
    first = await get_payment(t, ids[0])
    assert first is not None
    if first["bookingId"]:
        session = await maybe_one(t, repo.ORDER_FIRST_SESSION, [first["bookingId"]])
        await t.query(core_repo.ADVISORY_LOCK, [first["providerId"]])
        if session:
            await lock_session(t, session["id"])
    elif first["registrationId"]:
        await t.query(repo.ORDER_EVENT_LOCK, [first["registrationId"]])
    payments = await still_open(t, await t.query(repo.ORDER_PAYMENTS, [ids]), card)
    if not payments:
        return None
    if not await _verify_checkout(t, payments, payment_intent_id, current_quote_for, lead_id or payments[0]["id"], session_id):
        return None
    await t.query(repo.ORDER_MARK_SUCCEEDED, [[p["id"] for p in payments], payment_intent_id])
    for p in payments:
        await freeze_payment_purpose(t, payment_id=p["id"])
    if card:
        await save_card(t, first["payerUserId"], card)
    if any(p["amountCents"] > 0 for p in payments):
        await mark_guardian_verified(t, first["payerUserId"], first["id"])
    if first["bookingId"]:
        return await on_booking_order_paid(t, payments, "card_saved" if first["purpose"] == "card_setup" else "paid")
    return await on_registration_order_paid(t, payments)


async def reconcile_charge(t: Db, payment_id: str, payment_intent_id: str | None) -> Effects | None:
    target = await get_payment(t, payment_id)
    if target is not None:
        await lock_target_first(t, target)
    payment = await get_payment(t, payment_id, for_update=True)
    if payment is None or payment["mode"] != "off_session":
        return None
    if payment["status"] == "canceled":
        if await refund_late_charge(t, payment_id, payment_intent_id):
            return {"refunds": [payment_id], "charges": []}
        return None
    if payment["status"] != "pending" and payment["status"] != "failed":
        return None
    if payment["bookingId"] and await booking_settlement_held(t, payment["bookingId"]):
        if payment_intent_id:
            await t.query(repo.SETTLE_INTENT_SAVE, [payment_id, payment_intent_id])
        return None
    await t.query(repo.RECONCILE_SUCCEEDED, [payment_id, payment_intent_id])
    await freeze_payment_purpose(t, payment_id=payment_id)
    await apply_charge_outcome(t, payment, True, None)
    return None


async def apply_refunded(db: Db, payment_intent_id: str | None, refunded_cents: int) -> None:
    payments = await db.query(repo.REFUNDED_LIST, [payment_intent_id])
    asked = [p["refundRequestedCents"] + p["feeRefundRequestedCents"] for p in payments]
    from_app = min(refunded_cents, sum(asked))
    extra = refunded_cents - from_app
    for i, p in enumerate(payments):
        mine = min(asked[i], from_app)
        from_app -= mine
        more = min(max(0, p["totalCents"] - mine), extra)
        extra -= more
        own = refunded_cents if len(payments) == 1 else mine + more
        split = split_refunded_total(p, own)
        if p["purpose"] == "booking" and p["bookingId"] and split["price"] >= p["amountCents"]:
            await db.query(repo.clear_booking_refunded_sql(CLEAR_CLAIM), [p["bookingId"]])
        await record_refund(db, p["id"], split["price"], split["fee"], "processor")


async def apply_disputed(db: Db, payment_intent_id: str | None) -> None:
    rows = await db.query(repo.DISPUTED_PAYMENTS, [payment_intent_id])
    await db.query(repo.clear_booking_disputed_sql(CLEAR_CLAIM), [payment_intent_id])
    for r in rows:
        await enqueue(
            db,
            {
                "userId": r["providerUserId"],
                "kind": "payment.disputed",
                "title": "A payment was disputed",
                "body": f"A player disputed a {format_money(r['amount'])} charge with their bank. Check Money for details.",
                "link": "/money",
            },
        )


async def apply_account_status(db: Db, account_id: str, charges_enabled: bool, payouts_enabled: bool) -> None:
    await db.query(repo.APPLY_ACCOUNT_STATUS, [account_id, charges_enabled, payouts_enabled])


async def apply_subscription(db: Db, e: ProcessorEvent) -> None:
    await db.query(repo.APPLY_SUBSCRIPTION, [e["providerId"], e["subscriptionId"], e["status"], e["periodEnd"]])


async def apply_processor_event(
    db: Db, event_id: str, event: ProcessorEvent, source: Literal["stripe", "dev"], current_quote_for: CurrentQuoteFor | None = None
) -> Literal["duplicate", "processed"]:
    from app.domains.todo.service.todo_completion import record_completion, settle_watch

    watch = None
    watch_data: dict[str, Any] = {}
    if event.get("type") in ("checkout.completed", "payment.succeeded") and event.get("paymentId"):
        watch, watch_data = await settle_watch(db, event["paymentId"])
    async with tx() as t:
        fresh = await t.query(repo.PROCESSED_INSERT, [event_id, source])
        result: Literal["duplicate", "processed"] = "duplicate"
        effects: Effects | None = None
        if fresh:
            kind = event.get("type")
            provider = current_quote_for or default_quote_for
            if kind == "checkout.completed":
                effects = await settle_checkout(t, event["paymentId"], event.get("paymentIntentId"), event.get("card"), provider, event.get("sessionId"))
            elif kind == "checkout.expired":
                await expire_checkout(t, event["paymentId"])
            elif kind == "payment.succeeded":
                effects = await reconcile_charge(t, event["paymentId"], event["paymentIntentId"])
            elif kind == "payment.refunded":
                await apply_refunded(t, event["paymentIntentId"], event["refundedCents"])
            elif kind == "payment.disputed":
                await apply_disputed(t, event["paymentIntentId"])
            elif kind == "account.updated":
                await apply_account_status(t, event["accountId"], event["chargesEnabled"], event["payoutsEnabled"])
            elif kind == "subscription.updated":
                await apply_subscription(t, event)
            elif kind == "card.detached":
                await t.query(core_repo.CARD_DETACHED, [event["cardId"]])
            result = "processed"
    if result == "processed":
        await record_processor_event(db, event_id, dict(event), source)
    if watch is not None and result == "processed":
        await record_completion(watch, watch_data, None)
    elif result == "processed" and watch_data.get("payerUserId"):
        from app.domains.todo.service.pending_cards import enqueue_pending

        await enqueue_pending(watch_data["payerUserId"], "money.cardPaid", watch_data, None)
    if result == "processed" and watch_data.get("invitedBids"):
        from app.domains.todo.service.invite_endings import write_invite_ended

        for bid in watch_data["invitedBids"]:
            await write_invite_ended(db, "accept", booking_id=bid, sides="coach")
    if effects:
        await run_effects(db, effects)
    return result
