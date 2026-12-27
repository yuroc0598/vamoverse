from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.ids import new_id
from app.core.log import logger
from app.core.numbers import round_half_up
from app.domains.payments.repo import core as repo
from app.domains.payments.service.plans import effective_plan, platform_fee_cents
from app.domains.payments.service.processor import get_processor
from app.shared.fees import processing_fee_cents

if TYPE_CHECKING:
    from app.domains.payments.service.quote_core import MoneyQuote
    from app.domains.payments.types import (
        Card,
        ChargeOutcomeHandler,
        ChargeResult,
        CheckoutRequest,
        CheckoutTarget,
        NewPayment,
        OffSessionOutcome,
        OpenCheckoutItem,
        Payment,
        ProviderPlan,
        RefundOptions,
        RefundShare,
        RefundSplit,
    )


async def get_payment(db: Db, payment_id: str, *, for_update: bool | None = None) -> Payment | None:
    return await maybe_one(db, repo.GET_PAYMENT_FOR_UPDATE if for_update else repo.GET_PAYMENT, [payment_id])


async def _provider_plan(db: Db, provider_id: str) -> ProviderPlan:
    row = await maybe_one(db, repo.PROVIDER_PLAN, [provider_id])
    if row is None:
        raise fail.not_found("Coach")
    return {"plan": effective_plan(row), "accountId": row["accountId"], "chargesEnabled": row["chargesEnabled"]}


def _can_collect(provider: ProviderPlan) -> bool:
    return bool(provider["chargesEnabled"]) and bool(provider["accountId"]) and not provider.get("payoutsDisconnected")


async def _insert_payment(db: Db, p: NewPayment, provider: ProviderPlan, mode: Literal["checkout", "off_session"], payment_method_id: str | None) -> str:
    payment_id = new_id("pay")
    await db.query(
        repo.INSERT_PAYMENT,
        [
            payment_id,
            p["providerId"],
            p["payerUserId"],
            p["purpose"],
            p.get("bookingId"),
            p.get("packagePurchaseId"),
            p["amountCents"],
            platform_fee_cents(provider["plan"], p["amountCents"]),
            mode,
            payment_method_id,
            (await get_processor()).name,
            p.get("registrationId"),
            p["processingFeeCents"] if p.get("processingFeeCents") is not None else processing_fee_cents(p["amountCents"]),
            p.get("orderId"),
        ],
    )
    return payment_id


async def create_checkout_payment(db: Db, p: NewPayment) -> str:
    provider = await _provider_plan(db, p["providerId"])
    if not _can_collect(provider):
        raise fail.payment_required("This coach isn’t set up to take card payments right now.")
    return await _insert_payment(db, p, provider, "checkout", None)


async def default_payment_method(db: Db, user_id: str) -> Card | None:
    return await maybe_one(db, repo.DEFAULT_METHOD, [user_id])


async def create_off_session_payment(db: Db, p: NewPayment) -> OffSessionOutcome:
    card = await default_payment_method(db, p["payerUserId"])
    if card is None:
        return {"blocked": "no_card"}
    provider = await _provider_plan(db, p["providerId"])
    return {"paymentId": await _insert_payment(db, p, provider, "off_session", card["id"]), "deferred": not _can_collect(provider)}


async def save_card(db: Db, user_id: str, card: Card) -> None:
    await db.query(repo.SAVE_CARD_CLEAR, [user_id])
    await db.query(repo.SAVE_CARD_UPSERT, [card["id"], user_id, (await get_processor()).name])


async def customer_for(db: Db, user_id: str) -> str:
    user = await maybe_one(db, repo.CUSTOMER_USER, [user_id])
    if user is None:
        raise fail.not_found("Account")
    customer_id = await (await get_processor()).ensure_customer(user)
    if customer_id != user["customerId"]:
        await db.query(repo.SET_CUSTOMER, [user_id, customer_id])
    return customer_id


async def open_checkout(
    db: Db,
    payment_id: str,
    *,
    description: str,
    success_url: str,
    cancel_url: str,
    expires_at: datetime,
    items: list[OpenCheckoutItem] | None = None,
    quote: MoneyQuote | None = None,
) -> str:
    if quote is None:
        raise fail.conflict("This can no longer be paid.", {"reason": "nothing_payable"})
    head = await get_payment(db, payment_id)
    if head is None or head["mode"] != "checkout":
        raise fail.not_found("Payment")
    if head["checkoutUrl"] and head["quoteVersion"] == quote["version"]:
        return head["checkoutUrl"]
    customer = await customer_for(db, head["payerUserId"])
    async with tx() as t:
        payment = await get_payment(t, payment_id, for_update=True)
        if payment is None or payment["mode"] != "checkout":
            raise fail.not_found("Payment")
        if payment["checkoutUrl"] and payment["quoteVersion"] == quote["version"]:
            return payment["checkoutUrl"]
        old_session = payment["checkoutSessionId"] if payment["checkoutUrl"] else None
        provider = await _provider_plan(t, payment["providerId"])
        group = await t.query(repo.OPEN_GROUP, [[i["paymentId"] for i in items]]) if items else [payment]
        by_id: dict[str, Payment] = {p["id"]: p for p in group}
        checkout: CheckoutRequest = {
            "paymentId": payment_id,
            "mode": "setup" if payment["purpose"] == "card_setup" else "payment",
            "customerId": customer,
            "description": description,
            "amountCents": sum(p["amountCents"] for p in group),
            "processingFeeCents": sum(p["processingFeeCents"] for p in group),
            "platformFeeCents": sum(p["platformFeeCents"] for p in group),
            "items": [{**i, "amountCents": by_id[i["paymentId"]]["amountCents"]} for i in items] if items else None,
            "destinationAccountId": provider["accountId"],
            "successUrl": success_url,
            "cancelUrl": cancel_url,
            "expiresAt": expires_at,
        }
        session = await (await get_processor()).create_checkout(checkout)
        if old_session and old_session != session["id"]:
            await (await get_processor()).expire_checkout(old_session)
        await t.query(repo.OPEN_CHECKOUT_UPDATE, [payment_id, session["id"], session["url"]])
        if items:
            await t.query(repo.OPEN_CHECKOUT_GROUP_UPDATE, [payment_id, session["url"], [i["paymentId"] for i in items]])
        await t.query(repo.QUOTE_STORE, [[p["id"] for p in group], quote["version"], dict(quote)])
        return session["url"]


async def cancel_open_checkouts(t: Db, target: CheckoutTarget) -> list[str]:
    if "orderId" in target:
        sql, target_id = repo.CANCEL_OPEN_ORDER, target["orderId"]
    elif "bookingId" in target:
        sql = repo.cancel_open_sql("booking_id", "bookings")
        target_id = target["bookingId"]
    else:
        sql = repo.cancel_open_sql("registration_id", "event_registrations")
        target_id = target["registrationId"]
    rows = await t.query(sql, [target_id])
    return [r["id"] for r in rows]


async def close_checkouts(db: Db, target: CheckoutTarget) -> None:
    member: CheckoutTarget | None = None if "orderId" in target else target
    if "orderId" in target:
        found = await db.query(repo.CLOSE_ORDER_BOOKING, [target["orderId"]])
        regs: list[dict[str, Any]] = []
        if not found:
            regs = await db.query(repo.CLOSE_ORDER_REGISTRATION, [target["orderId"]])
        if found:
            member = {"bookingId": found[0]["id"]}
        elif regs:
            member = {"registrationId": regs[0]["id"]}
        else:
            member = None
    if member is None:
        return
    async with tx() as t:
        found_ids = await cancel_open_checkouts(t, member)
    await expire_checkouts(found_ids)


async def expire_checkouts(session_ids: list[str]) -> None:
    processor = await get_processor()
    for session_id in set(session_ids):
        try:
            await processor.expire_checkout(session_id)
        except Exception as error:
            logger.error("payments.expire_checkout_failed", {"error": error, "sessionId": session_id})


async def request_refund(db: Db, payment_id: str, amount_cents: int, opts: RefundOptions) -> int:
    if amount_cents <= 0:
        return 0
    rows = await db.query(repo.REQUEST_REFUND, [payment_id, amount_cents, opts.get("withFee"), opts.get("feeCents"), opts.get("dayId")])
    return rows[0]["added"] if rows else 0


async def _settle_refund(t: Db, refund_id: str) -> bool:
    found = await maybe_one(t, repo.SETTLE_INTENT, [refund_id])
    intent = found["intent"] if found else None
    await t.query(repo.ADVISORY_LOCK, [f"payment-refund:{intent if intent is not None else refund_id}"])
    p = await maybe_one(t, repo.REFUND_ROW_BY_ID, [refund_id])
    if p is None:
        return False
    shared = await t.query(repo.REFUND_ROW_BY_INTENT, [p["intent"]]) if p["intent"] else [p]
    processor = await get_processor()
    refunded = False
    if p["requested"] + p["feeRequested"] > p["refunded"] + p["feeRefunded"]:
        try:
            if p["intent"]:
                await processor.refund(
                    p["intent"],
                    sum(max(r["requested"] + r["feeRequested"], r["refunded"] + r["feeRefunded"]) for r in shared),
                    p["id"],
                )
        except Exception as error:
            logger.error("payments.refund_failed", {"paymentId": p["id"], "error": error})
            return False
        await record_refund(t, p["id"], p["requested"], p["feeRequested"], "app")
        refunded = True
    if p["coachShare"] > p["reversed"]:
        try:
            if p["intent"]:
                await processor.reverse_transfer(p["intent"], sum(max(r["coachShare"], r["reversed"]) for r in shared), p["id"])
            await t.query(repo.REVERSED_UPDATE, [p["id"], p["coachShare"]])
        except Exception as error:
            logger.error("payments.reversal_failed", {"paymentId": p["id"], "error": error})
    return refunded


async def execute_refunds(db: Db, payment_ids: list[str] | None = None) -> int:
    if payment_ids is not None:
        due = await db.query(repo.DUE_REFUNDS_FILTERED, [payment_ids])
    else:
        due = await db.query(repo.DUE_REFUNDS_ALL, [])
    done = 0
    for row in due:
        try:
            async with tx() as t:
                if await _settle_refund(t, row["id"]):
                    done += 1
        except Exception as error:
            logger.error("payments.refund_failed", {"paymentId": row["id"], "error": error})
    return done


def _platform_fee_share(platform_fee: int, amount: int, refunded_cents: int) -> int:
    return round_half_up(platform_fee * refunded_cents / amount) if amount else 0


async def void_payment_refund(t: Db, payment_id: str, cents: int) -> bool:
    found = await maybe_one(t, repo.SETTLE_INTENT, [payment_id])
    intent = found["intent"] if found else None
    await t.query(repo.ADVISORY_LOCK, [f"payment-refund:{intent if intent is not None else payment_id}"])
    current = await maybe_one(t, repo.REFUND_ROW_BY_ID, [payment_id])
    if current is None or current["refunded"] + current["feeRefunded"] > 0:
        return False
    await t.query(repo.VOID_REFUND_SUBTRACT, [payment_id, cents])
    return True


async def record_refund(t: Db, payment_id: str, price_total: int, fee_total: int, source: Literal["app", "processor"]) -> int:
    row = await maybe_one(t, repo.RECORD_REFUND_ROW, [payment_id])
    if row is None:
        return 0
    total = max(row["refunded"], min(price_total, row["amount"]))
    fee_done = max(row["feeRefunded"], min(fee_total, row["processingFee"]))
    delta = total - row["refunded"]
    fee_delta = fee_done - row["feeRefunded"]
    if delta <= 0 and fee_delta <= 0:
        return 0
    await t.query(repo.RECORD_REFUND_UPDATE, [payment_id, total, fee_done])
    await t.query(
        repo.REFUND_INSERT,
        [
            new_id("rfd"),
            payment_id,
            delta,
            _platform_fee_share(row["fee"], row["amount"], total) - _platform_fee_share(row["fee"], row["amount"], row["refunded"]),
            fee_delta,
            source,
            row["refundDayId"],
        ],
    )
    return delta


def split_refunded_total(p: RefundSplit, refunded_total: int) -> RefundShare:
    from_app = min(refunded_total, p["refundRequestedCents"] + p["feeRefundRequestedCents"])
    app_price = min(from_app, p["refundRequestedCents"])
    extra = refunded_total - from_app
    extra_price = min(extra, p["amountCents"] - app_price)
    return {"price": app_price + extra_price, "fee": min(p["processingFeeCents"], from_app - app_price + extra - extra_price)}


MAX_CHARGE_ATTEMPTS = 3


async def refund_late_charge(t: Db, payment_id: str, payment_intent_id: str | None) -> bool:
    rows = await t.query(repo.LATE_CHARGE_UPDATE, [payment_id, payment_intent_id])
    return len(rows) > 0


async def lock_target_first(t: Db, payment: Payment) -> None:
    if payment.get("bookingId"):
        await t.query(repo.ADVISORY_LOCK, [payment["providerId"]])
        await t.query(repo.LOCK_BOOKING_SESSION, [payment["bookingId"]])
        await t.query(repo.LOCK_BOOKING, [payment["bookingId"]])
    elif payment.get("registrationId"):
        await t.query(repo.LOCK_EVENT, [payment["registrationId"]])
        await t.query(repo.LOCK_REGISTRATION, [payment["registrationId"]])


async def charge_pending_off_session(db: Db, on_outcome: ChargeOutcomeHandler, payment_ids: list[str] | None = None) -> int:
    now = clock.business_now()
    if payment_ids is not None:
        pending = await db.query(repo.PENDING_OFF_SESSION_FILTERED, [MAX_CHARGE_ATTEMPTS, payment_ids, now])
    else:
        pending = await db.query(repo.PENDING_OFF_SESSION_ALL, [MAX_CHARGE_ATTEMPTS, now])
    settled = 0
    for payment in pending:
        claimed = await db.query(repo.CLAIM_ATTEMPT, [payment["id"], payment["attempts"]])
        if not claimed:
            continue
        try:
            result = await (await get_processor()).charge_off_session(
                {
                    "paymentId": payment["id"],
                    "customerId": await customer_for(db, payment["payerUserId"]),
                    "paymentMethodId": payment["paymentMethodId"],
                    "description": payment["purpose"].replace("_", " "),
                    "amountCents": payment["amountCents"],
                    "processingFeeCents": payment["processingFeeCents"],
                    "platformFeeCents": payment["platformFeeCents"],
                    "destinationAccountId": payment["accountId"],
                }
            )
        except Exception as error:
            logger.error("payments.charge_error", {"paymentId": payment["id"], "attempt": payment["attempts"] + 1, "error": error})
            if payment["attempts"] + 1 < MAX_CHARGE_ATTEMPTS:
                continue
            result: ChargeResult = {"ok": False, "message": "We couldn’t reach the card processor. Please check your card."}
        async with tx() as t:
            await lock_target_first(t, payment)
            applied = await t.query(
                repo.APPLY_OUTCOME_UPDATE,
                [
                    payment["id"],
                    "succeeded" if result.get("ok") else "failed",
                    result.get("paymentIntentId"),
                    None if result.get("ok") else result.get("message"),
                ],
            )
            if applied:
                await on_outcome(t, payment, result)
                refund_waived = False
            else:
                refund_waived = bool(result.get("ok")) and await refund_late_charge(t, payment["id"], result.get("paymentIntentId"))
        if refund_waived:
            await execute_refunds(db, [payment["id"]])
        settled += 1
    if payment_ids is not None:
        stranded = await db.query(repo.UNCOLLECTIBLE_OFF_SESSION_FILTERED, [payment_ids, now])
    else:
        stranded = await db.query(repo.UNCOLLECTIBLE_OFF_SESSION_ALL, [now])
    for payment in stranded:
        result: ChargeResult = {"ok": False, "message": "This coach isn’t set up to take card payments right now."}
        async with tx() as t:
            await lock_target_first(t, payment)
            applied = await t.query(repo.APPLY_OUTCOME_UPDATE, [payment["id"], "failed", None, result["message"]])
            if applied:
                await on_outcome(t, payment, result)
        settled += 1
    return settled


async def move_scheduled_charge(t: Db, *, booking_id: str, new_charge_at: datetime) -> int:
    rows = await t.query(repo.MOVE_SCHEDULED_CHARGE, [booking_id, new_charge_at])
    return len(rows)


async def drop_scheduled_charge(t: Db, *, booking_id: str) -> int:
    rows = await t.query(repo.DROP_SCHEDULED_CHARGE, [booking_id])
    return len(rows)
