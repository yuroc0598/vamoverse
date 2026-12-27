from __future__ import annotations

from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from app.core import settings, text
from app.core.clock import ms as clock_ms
from app.core.return_url import return_url
from app.domains.payments.service.stripe_objects import card_error_intent, read_metadata, required
from app.shared.wording import FEE_COPY

if TYPE_CHECKING:
    import stripe

    from app.domains.payments.types import (
        BankMask,
        Card,
        ChargeResult,
        CheckoutLookup,
        CheckoutRequest,
        CheckoutSession,
        ConnectedAccount,
        CustomerUser,
        OffSessionCharge,
        ProcessorEvent,
        SubscriptionCheckout,
        WebhookEvent,
    )

SUBSCRIPTION_STATUS = {
    "active": "active",
    "trialing": "active",
    "past_due": "past_due",
    "unpaid": "past_due",
    "canceled": "canceled",
    "incomplete_expired": "canceled",
    "incomplete": "past_due",
    "paused": "past_due",
}


API_VERSION = "2026-06-24.dahlia"


class StripeProcessor:
    name = "stripe"

    def __init__(self) -> None:
        import stripe

        base = settings.env("STRIPE_API_BASE")
        addresses: Any = {"api": base, "connect": base, "files": base, "meter_events": base} if base else None
        self._client = stripe.StripeClient(
            required("STRIPE_SECRET_KEY"), stripe_version=API_VERSION, base_addresses=addresses, http_client=stripe.HTTPXClient()
        )

    async def ensure_customer(self, user: CustomerUser) -> str:
        if user.get("customerId"):
            return user["customerId"] or ""
        params: stripe.params.CustomerCreateParams = {"name": user["name"], "metadata": {"user_id": user["id"]}}
        email, phone = user["email"], user["phone"]
        if email is not None:
            params["email"] = email
        if phone is not None:
            params["phone"] = phone
        customer = await self._client.v1.customers.create_async(params, {"idempotency_key": f"customer:{user['id']}"})
        return customer.id

    async def create_connected_account(self, provider: ConnectedAccount) -> str:
        params: Any = {
            "type": "express",
            "country": "US",
            "business_type": "individual",
            "capabilities": {"card_payments": {"requested": True}, "transfers": {"requested": True}},
            "business_profile": {"mcc": "7997", "product_description": "Tennis lessons and paid hitting"},
            "metadata": {"provider_id": provider["id"]},
        }
        if provider.get("email") is not None:
            params["email"] = provider["email"]
        account = await self._client.v1.accounts.create_async(params, {"idempotency_key": f"account:{provider['id']}"})
        return account.id

    async def onboarding_link(self, account_id: str, provider_id: str) -> str:
        link = await self._client.v1.account_links.create_async(
            {
                "account": account_id,
                "type": "account_onboarding",
                "refresh_url": return_url("/settings/payouts?refresh=1", "done"),
                "return_url": return_url("/settings/payouts?returned=1", "done"),
            }
        )
        return link.url

    async def account_status(self, account_id: str) -> dict[str, bool]:
        account = await self._client.v1.accounts.retrieve_async(account_id)
        return {"chargesEnabled": bool(account.charges_enabled), "payoutsEnabled": bool(account.payouts_enabled)}

    async def bank_account(self, account_id: str) -> BankMask | None:
        found = await self._client.v1.accounts.external_accounts.list_async(account_id, {"object": "bank_account", "limit": 1})
        for item in found.data:
            if item.object == "bank_account":
                return {"last4": item.last4, "bankName": getattr(item, "bank_name", None)}
        return None

    async def expire_checkout(self, session_id: str) -> None:
        session = await self._client.v1.checkout.sessions.retrieve_async(session_id)
        if session.status == "open":
            await self._client.v1.checkout.sessions.expire_async(session_id)

    async def lookup_checkout(self, session_id: str, payment_id: str) -> CheckoutLookup:
        try:
            session = await self._client.v1.checkout.sessions.retrieve_async(session_id)
            metadata = read_metadata(session)
            if session.id != session_id or session.mode != "payment" or metadata.get("payment_id") != payment_id:
                return {"state": "unknown"}
            if session.status == "open":
                return {"state": "open"}
            if session.status == "expired":
                return {"state": "expired"} if session.payment_status == "unpaid" else {"state": "unknown"}
            if session.status != "complete":
                return {"state": "unknown"}
            if session.payment_status == "unpaid":
                return {"state": "open"}
            if session.payment_status != "paid":
                return {"state": "unknown"}
            raw_intent = getattr(session, "payment_intent", None)
            intent_id = raw_intent if isinstance(raw_intent, str) else getattr(raw_intent, "id", None)
            if not intent_id:
                return {"state": "unknown"}
            intent = await self._client.v1.payment_intents.retrieve_async(intent_id)
            intent_metadata = read_metadata(intent)
            if intent.id != intent_id or intent.status not in ("succeeded", "requires_capture") or intent_metadata.get("payment_id") != payment_id:
                return {"state": "unknown"}
            return {"state": "completed", "paymentIntentId": intent_id, "card": await self._card(intent.payment_method)}
        except Exception:
            return {"state": "unknown"}

    async def create_checkout(self, req: CheckoutRequest) -> CheckoutSession:
        common: dict[str, Any] = {
            "customer": req["customerId"],
            "success_url": req["successUrl"],
            "cancel_url": req["cancelUrl"],
            "expires_at": clock_ms(req["expiresAt"]) // 1000,
            "metadata": {"payment_id": req["paymentId"]},
        }
        if req.get("mode") == "setup":
            payload: Any = {
                **common,
                "mode": "setup",
                "currency": "usd",
                "payment_method_types": ["card"],
                "setup_intent_data": {
                    "description": req["description"],
                    "metadata": {"payment_id": req["paymentId"]},
                },
                "custom_text": {"submit": {"message": text.cut(req["description"], 0, 1200)}},
            }
            session = await self._client.v1.checkout.sessions.create_async(payload, {"idempotency_key": f"checkout:{req['paymentId']}"})
        else:
            items = req.get("items") or [{"paymentId": req["paymentId"], "name": req["description"], "amountCents": req["amountCents"]}]
            line_items = [
                {
                    "quantity": 1,
                    "price_data": {
                        "currency": "usd",
                        "unit_amount": item["amountCents"],
                        "product_data": {"name": item["name"]},
                    },
                }
                for item in items
            ]
            if req.get("processingFeeCents"):
                line_items.append(
                    {
                        "quantity": 1,
                        "price_data": {
                            "currency": "usd",
                            "unit_amount": req["processingFeeCents"],
                            "product_data": {"name": FEE_COPY["processingFee"]},
                        },
                    }
                )
            payload = {
                **common,
                "mode": "payment",
                "payment_method_types": ["card"],
                "line_items": line_items,
                "payment_intent_data": {
                    **(
                        {"application_fee_amount": req.get("platformFeeCents", 0) + req.get("processingFeeCents", 0)}
                        if req.get("platformFeeCents", 0) + req.get("processingFeeCents", 0)
                        else {}
                    ),
                    "capture_method": "manual",
                    "on_behalf_of": req["destinationAccountId"],
                    "transfer_data": {"destination": req["destinationAccountId"]},
                    "setup_future_usage": "off_session",
                    "metadata": {"payment_id": req["paymentId"]},
                },
            }
            session = await self._client.v1.checkout.sessions.create_async(payload, {"idempotency_key": f"checkout:{req['paymentId']}"})
        if not session.url:
            raise RuntimeError("Stripe did not return a checkout URL")
        return {"id": session.id, "url": session.url}

    async def charge_off_session(self, req: OffSessionCharge) -> ChargeResult:
        import stripe

        params: Any = {
            "amount": req["amountCents"] + req["processingFeeCents"],
            "currency": "usd",
            "customer": req["customerId"],
            "payment_method": req["paymentMethodId"],
            "off_session": True,
            "confirm": True,
            "description": f"{req['description']} (includes a processing fee)" if req.get("processingFeeCents") else req["description"],
            "on_behalf_of": req["destinationAccountId"],
            "transfer_data": {"destination": req["destinationAccountId"]},
            "metadata": {"payment_id": req["paymentId"]},
        }
        if req.get("platformFeeCents", 0) + req.get("processingFeeCents", 0):
            params["application_fee_amount"] = req.get("platformFeeCents", 0) + req.get("processingFeeCents", 0)
        try:
            intent = await self._client.v1.payment_intents.create_async(
                params,
                {"idempotency_key": f"charge:{req['paymentId']}"},
            )
            if intent.status == "succeeded":
                return {"ok": True, "paymentIntentId": intent.id}
            return {"ok": False, "message": "The card needs attention.", "paymentIntentId": intent.id}
        except stripe.CardError as error:
            result: ChargeResult = {"ok": False, "message": str(error)}
            intent = card_error_intent(error)
            if intent is not None:
                result["paymentIntentId"] = intent
            return result

    async def capture_payment(self, payment_intent_id: str, payment_id: str) -> None:
        await self._client.v1.payment_intents.capture_async(payment_intent_id, {}, {"idempotency_key": f"capture:{payment_id}"})

    async def release_payment(self, payment_intent_id: str, payment_id: str) -> None:
        await self._client.v1.payment_intents.cancel_async(payment_intent_id, {}, {"idempotency_key": f"release:{payment_id}"})

    async def _charge_of(self, payment_intent_id: str) -> stripe.Charge:
        intent = await self._client.v1.payment_intents.retrieve_async(payment_intent_id, {"expand": ["latest_charge"]})
        latest = getattr(intent, "latest_charge", None)
        charge = await self._client.v1.charges.retrieve_async(latest) if isinstance(latest, str) else latest
        if charge is None:
            raise RuntimeError(f"No charge for {payment_intent_id}")
        return charge

    async def refund(self, payment_intent_id: str, refunded_total_cents: int, payment_id: str) -> None:
        charge = await self._charge_of(payment_intent_id)
        remaining = min(refunded_total_cents, charge.amount) - charge.amount_refunded
        if remaining > 0:
            await self._client.v1.refunds.create_async(
                {"payment_intent": payment_intent_id, "amount": remaining},
                {"idempotency_key": f"refund:{payment_id}:from:{charge.amount_refunded}"},
            )

    async def reverse_transfer(self, payment_intent_id: str, reversed_total_cents: int, payment_id: str) -> None:
        charge = await self._charge_of(payment_intent_id)
        raw_transfer = getattr(charge, "transfer", None)
        transfer_id = raw_transfer if isinstance(raw_transfer, str) else getattr(raw_transfer, "id", None)
        if not transfer_id:
            raise RuntimeError(f"No transfer to reverse for {payment_intent_id}")
        transfer = await self._client.v1.transfers.retrieve_async(transfer_id)
        remaining = min(reversed_total_cents, transfer.amount) - transfer.amount_reversed
        if remaining > 0:
            await self._client.v1.transfers.reversals.create_async(
                transfer_id,
                {"amount": remaining},
                {"idempotency_key": f"reverse:{payment_id}:from:{transfer.amount_reversed}"},
            )

    async def subscription_checkout(self, req: SubscriptionCheckout) -> str:
        payload: Any = {
            "mode": "subscription",
            "customer": req["customerId"],
            "payment_method_types": ["card"],
            "line_items": [{"price": required("STRIPE_PRO_PRICE_ID"), "quantity": 1}],
            "subscription_data": {"metadata": {"provider_id": req["providerId"]}},
            "success_url": return_url("/settings/payouts?subscribed=1", "paid"),
            "cancel_url": return_url("/settings/payouts", "cancelled"),
        }
        session = await self._client.v1.checkout.sessions.create_async(payload)
        if not session.url:
            raise RuntimeError("Stripe did not return a checkout URL")
        return session.url

    async def billing_portal(self, customer_id: str, provider_id: str, return_to: str | None = None) -> str:
        session = await self._client.v1.billing_portal.sessions.create_async(
            {"customer": customer_id, "return_url": return_url(return_to or "/settings/payouts", "done")}
        )
        return session.url

    async def _card(self, payment_method: str | dict[str, Any] | stripe.PaymentMethod | None) -> Card | None:
        if not payment_method:
            return None
        pm = await self._client.v1.payment_methods.retrieve_async(payment_method) if isinstance(payment_method, str) else payment_method
        pm_id = pm.id if not isinstance(pm, dict) else pm.get("id")
        return {"id": pm_id if isinstance(pm_id, str) else ""}

    async def parse_webhook(self, raw_body: bytes | str, signature: str | None) -> WebhookEvent:
        import stripe

        event = stripe.Webhook.construct_event(raw_body, signature or "", required("STRIPE_WEBHOOK_SECRET"))
        return {"eventId": event.id, "event": await self._normalize(event)}

    async def _completed_session(self, s: stripe.StripeObject) -> ProcessorEvent:
        payment_id = read_metadata(s).get("payment_id")
        if not payment_id:
            return {"type": "ignored"}
        if getattr(s, "mode", None) == "setup":
            raw_setup = getattr(s, "setup_intent", None)
            setup = await self._client.v1.setup_intents.retrieve_async(raw_setup) if isinstance(raw_setup, str) else raw_setup
            setup_pm = getattr(setup, "payment_method", None) if setup is not None else None
            return {
                "type": "checkout.completed",
                "paymentId": payment_id,
                "paymentIntentId": None,
                "sessionId": getattr(s, "id", None),
                "card": await self._card(setup_pm),
            }
        raw_intent = getattr(s, "payment_intent", None)
        intent_id = raw_intent if isinstance(raw_intent, str) else getattr(raw_intent, "id", None)
        intent = await self._client.v1.payment_intents.retrieve_async(intent_id) if intent_id else None
        intent_pm = getattr(intent, "payment_method", None) if intent is not None else None
        return {
            "type": "checkout.completed",
            "paymentId": payment_id,
            "paymentIntentId": intent_id,
            "sessionId": getattr(s, "id", None),
            "card": await self._card(intent_pm),
        }

    async def _subscription_event(self, kind: str, sub: stripe.StripeObject) -> ProcessorEvent:
        provider_id = read_metadata(sub).get("provider_id")
        if not provider_id:
            return {"type": "ignored"}
        raw_items: Any = getattr(getattr(sub, "items", None), "data", None) or []
        first: Any = raw_items[0] if raw_items else None
        period_end = first.get("current_period_end") if isinstance(first, dict) else getattr(first, "current_period_end", None) if first is not None else None
        raw_status: Any = getattr(sub, "status", None)
        status = (
            "canceled"
            if kind == "customer.subscription.deleted"
            else SUBSCRIPTION_STATUS.get(raw_status, "past_due")
            if isinstance(raw_status, str)
            else "past_due"
        )
        return {
            "type": "subscription.updated",
            "providerId": provider_id,
            "subscriptionId": sub["id"],
            "status": status,
            "periodEnd": datetime.fromtimestamp(period_end, UTC) if period_end else None,
        }

    async def _normalize(self, e: stripe.Event) -> ProcessorEvent:
        kind = e.type
        if kind == "checkout.session.completed":
            return await self._completed_session(e.data.object)
        if kind == "checkout.session.expired":
            payment_id = read_metadata(e.data.object).get("payment_id")
            return {"type": "checkout.expired", "paymentId": payment_id} if payment_id else {"type": "ignored"}
        if kind == "payment_intent.succeeded":
            intent = e.data.object
            payment_id = read_metadata(intent).get("payment_id")
            return {"type": "payment.succeeded", "paymentId": payment_id, "paymentIntentId": intent.id} if payment_id else {"type": "ignored"}
        if kind == "charge.refunded":
            charge = e.data.object
            raw_intent = getattr(charge, "payment_intent", None)
            intent_id = raw_intent if isinstance(raw_intent, str) else getattr(raw_intent, "id", None)
            return {"type": "payment.refunded", "paymentIntentId": intent_id, "refundedCents": charge.amount_refunded} if intent_id else {"type": "ignored"}
        if kind == "charge.dispute.created":
            dispute = e.data.object
            raw_intent = getattr(dispute, "payment_intent", None)
            intent_id = raw_intent if isinstance(raw_intent, str) else getattr(raw_intent, "id", None)
            return {"type": "payment.disputed", "paymentIntentId": intent_id} if intent_id else {"type": "ignored"}
        if kind == "account.updated":
            a = e.data.object
            return {
                "type": "account.updated",
                "accountId": a.id,
                "chargesEnabled": bool(a.charges_enabled),
                "payoutsEnabled": bool(a.payouts_enabled),
            }
        if kind in ("customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"):
            return await self._subscription_event(kind, e.data.object)
        if kind == "payment_method.detached":
            return {"type": "card.detached", "cardId": e.data.object.id}
        return {"type": "ignored"}
