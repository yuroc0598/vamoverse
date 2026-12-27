from __future__ import annotations

from typing import TYPE_CHECKING
from uuid import uuid4

from app.core import clock
from app.core import settings as core_settings
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.return_url import return_url
from app.domains.bookings.service.checkout import card_setup_text
from app.domains.bookings.service.links import booking_path
from app.domains.bookings.service.records import require_booking
from app.domains.events.service.links import registration_path
from app.domains.payments.service.core import get_payment
from app.domains.schedule.service.sessions import require_session
from app.domains.settlement.repo import settlement as repo
from app.domains.settlement.service.settlement import apply_processor_event

if TYPE_CHECKING:
    from app.domains.payments.types import DescribedPayment, ProcessorEvent, SimulatedAction


async def describe_payment(db: Db, payment_id: str) -> DescribedPayment | None:
    payment = await get_payment(db, payment_id)
    if payment is None:
        return None
    cancel_url: str | None = None
    if payment["bookingId"]:
        booking = await require_booking(db, payment["bookingId"])
        if payment["purpose"] in ("late_cancel_fee", "no_show_fee"):
            cancel_url = return_url(booking_path(booking["id"]), "cancelled")
        else:
            cancel_url = return_url(f"/s/{booking['sessionId']}", "cancelled")
    if payment["purpose"] != "card_setup":
        return {"payment": payment, "group": await maybe_one(db, repo.CHECKOUT_GROUP, [payment["id"]]), "setupText": None, "cancelUrl": cancel_url}
    booking = await require_booking(db, payment["bookingId"]) if payment["bookingId"] else None
    text = await card_setup_text(db, booking, await require_session(db, booking["sessionId"])) if booking else None
    return {"payment": payment, "group": None, "setupText": text, "cancelUrl": cancel_url}


async def simulate(db: Db, action: SimulatedAction, target_id: str) -> str:
    if not core_settings.dev_payments_enabled():
        raise fail.not_found("Page")

    async def emit(event: ProcessorEvent) -> None:
        await apply_processor_event(db, f"dev_{uuid4()}", event, "dev")

    if action == "checkout":
        payment = await get_payment(db, target_id)
        if payment is None:
            raise fail.not_found("Payment")
        await emit(
            {
                "type": "checkout.completed",
                "paymentId": target_id,
                "paymentIntentId": f"pi_dev_{target_id}" if payment["amountCents"] > 0 else None,
                "card": {"id": f"pm_dev_{payment['payerUserId'][-8:]}"},
            }
        )
        if payment["purpose"] == "card_setup" and payment["bookingId"]:
            return return_url(f"{booking_path(payment['bookingId'])}&saved=1", "card_saved")
        if payment["bookingId"]:
            return return_url(f"{booking_path(payment['bookingId'])}&paid=1", "paid")
        if payment["registrationId"]:
            return return_url(f"{registration_path(payment['registrationId'])}&paid=1", "paid")
        return return_url("/today?package=1", "paid")
    if action == "connect":
        row = await maybe_one(db, repo.PROVIDER_ACCOUNT, [target_id])
        if row is None or not row.get("accountId"):
            raise fail.not_found("Payout account")
        await emit({"type": "account.updated", "accountId": row["accountId"], "chargesEnabled": True, "payoutsEnabled": True})
        return return_url("/settings/payouts?returned=1", "done")
    if action == "subscribe" or action == "cancel_subscription":
        await emit(
            {
                "type": "subscription.updated",
                "providerId": target_id,
                "subscriptionId": f"sub_dev_{target_id[-12:]}",
                "status": "active" if action == "subscribe" else "canceled",
                "periodEnd": clock.from_ms(clock.ms(clock.now()) + 30 * 86_400_000),
            }
        )
        if action == "subscribe":
            return return_url("/settings/payouts?subscribed=1", "paid")
        return return_url("/settings/payouts?canceled=1", "done")
    if action == "manage_card":
        return return_url("/settings?card=done", "done")
    raise fail.bad_request("Invalid simulation")
