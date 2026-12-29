from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import settings

if TYPE_CHECKING:
    from app.domains.payments.types import (
        BankMask,
        ChargeResult,
        CheckoutLookup,
        CheckoutRequest,
        CheckoutSession,
        ConnectedAccount,
        CustomerUser,
        OffSessionCharge,
        SubscriptionCheckout,
        WebhookEvent,
    )


class DevProcessor:
    name = "dev"

    async def ensure_customer(self, user: CustomerUser) -> str:
        customer_id = user.get("customerId")
        if customer_id:
            return customer_id
        return f"cus_dev_{user['id'][-12:]}"

    async def create_connected_account(self, provider: ConnectedAccount) -> str:
        return f"acct_dev_{provider['id'][-12:]}"

    async def onboarding_link(self, account_id: str, provider_id: str) -> str:
        return f"{settings.app_url()}/dev/simulate?action=connect&id={provider_id}"

    async def account_status(self, account_id: str) -> dict[str, bool]:
        return {"chargesEnabled": True, "payoutsEnabled": True}

    async def bank_account(self, account_id: str) -> BankMask | None:
        return {"last4": "6789", "bankName": "Dev Bank"}

    async def create_checkout(self, req: CheckoutRequest) -> CheckoutSession:
        return {
            "id": f"cs_dev_{req['paymentId']}",
            "url": f"{settings.app_url()}/dev/simulate?action=checkout&id={req['paymentId']}",
        }

    async def expire_checkout(self, session_id: str) -> None:
        return None

    async def lookup_checkout(self, session_id: str, payment_id: str) -> CheckoutLookup:
        return {"state": "open"}

    async def charge_off_session(self, req: OffSessionCharge) -> ChargeResult:
        if req["paymentMethodId"].endswith("_declined"):
            return {"ok": False, "message": "Your card was declined."}
        return {"ok": True, "paymentIntentId": f"pi_dev_{req['paymentId']}"}

    async def capture_payment(self, payment_intent_id: str, payment_id: str) -> None:
        return None

    async def release_payment(self, payment_intent_id: str, payment_id: str) -> None:
        return None

    async def refund(self, payment_intent_id: str, refunded_total_cents: int, payment_id: str) -> None:
        return None

    async def reverse_transfer(self, payment_intent_id: str, reversed_total_cents: int, payment_id: str) -> None:
        return None

    async def subscription_checkout(self, req: SubscriptionCheckout) -> str:
        return f"{settings.app_url()}/dev/simulate?action=subscribe&id={req['providerId']}"

    async def billing_portal(self, customer_id: str, provider_id: str, return_to: str | None = None) -> str:
        if return_to:
            return f"{settings.app_url()}/dev/simulate?action=manage_card&id={customer_id}"
        return f"{settings.app_url()}/dev/simulate?action=cancel_subscription&id={provider_id}"

    async def parse_webhook(self, raw_body: bytes | str, signature: str | None = None) -> WebhookEvent:
        raise RuntimeError("The dev processor has no webhooks; use /dev/simulate")
