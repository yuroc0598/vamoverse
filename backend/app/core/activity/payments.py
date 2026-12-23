from typing import Any, Literal

from app.core.activity.config import activity_sink
from app.core.activity.record import record_event
from app.core.db import Db
from app.core.log import logger

NAMES: dict[str, str] = {
    "checkout.completed": "payment.card_paid",
    "payment.succeeded": "payment.card_paid",
    "checkout.expired": "payment.checkout_expired",
    "payment.refunded": "payment.refunded",
    "payment.disputed": "payment.disputed",
}

FIND_PAYMENT = (
    'SELECT id, payer_user_id AS "userId", purpose, amount_cents AS "amountCents", booking_id AS "bookingId", '
    'registration_id AS "registrationId", package_purchase_id AS "packagePurchaseId" '
    "FROM payments WHERE {column} = $1 ORDER BY created_at, id LIMIT 1"
)


async def record_processor_event(db: Db, event_id: str, event: dict[str, Any], source: Literal["stripe", "dev"]) -> None:
    event_type = event.get("type")
    name = NAMES.get(event_type) if isinstance(event_type, str) else None
    if not name or activity_sink() == "off":
        return
    try:
        by_intent = "paymentIntentId" in event and "paymentId" not in event
        key = event.get("paymentId", event.get("paymentIntentId"))
        if not key:
            return
        rows = await db.query(FIND_PAYMENT.format(column="payment_intent_id" if by_intent else "id"), [key])
        if not rows:
            return
        p = rows[0]
        record_event(
            {
                "source": source,
                "name": name,
                "userId": p["userId"],
                "requestId": event_id,
                "ok": True,
                "props": {
                    "paymentId": p["id"],
                    "purpose": p["purpose"],
                    "amountCents": p["amountCents"],
                    "bookingId": p.get("bookingId"),
                    "registrationId": p.get("registrationId"),
                    "packagePurchaseId": p.get("packagePurchaseId"),
                    "refundedCents": event.get("refundedCents") if event.get("type") == "payment.refunded" else None,
                },
            }
        )
    except Exception as error:
        logger.warn("activity.payment_event_failed", {"eventId": event_id, "error": error})


def record_charge(payment: dict[str, Any], ok: bool) -> None:
    record_event(
        {
            "source": "server",
            "name": "payment.charged" if ok else "payment.charge_failed",
            "userId": payment["payerUserId"],
            "ok": ok,
            "props": {
                "paymentId": payment["id"],
                "purpose": payment["purpose"],
                "amountCents": payment["amountCents"],
                "bookingId": payment.get("bookingId"),
                "registrationId": payment.get("registrationId"),
            },
        }
    )
