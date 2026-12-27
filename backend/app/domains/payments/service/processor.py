from __future__ import annotations

from typing import TYPE_CHECKING, Any, Protocol

from app.core import settings
from app.domains.payments.service.dev import DevProcessor
from app.domains.payments.service.stripe import StripeProcessor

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


class Processor(Protocol):
    @property
    def name(self) -> str: ...

    async def ensure_customer(self, user: CustomerUser) -> str: ...

    async def create_connected_account(self, provider: ConnectedAccount) -> str: ...

    async def onboarding_link(self, account_id: str, provider_id: str) -> str: ...

    async def account_status(self, account_id: str) -> dict[str, bool]: ...

    async def bank_account(self, account_id: str) -> BankMask | None: ...

    async def create_checkout(self, req: CheckoutRequest) -> CheckoutSession: ...

    async def expire_checkout(self, session_id: str) -> None: ...

    async def lookup_checkout(self, session_id: str, payment_id: str) -> CheckoutLookup: ...

    async def charge_off_session(self, req: OffSessionCharge) -> ChargeResult: ...

    async def capture_payment(self, payment_intent_id: str, payment_id: str) -> None: ...

    async def release_payment(self, payment_intent_id: str, payment_id: str) -> None: ...

    async def refund(self, payment_intent_id: str, refunded_total_cents: int, payment_id: str) -> None: ...

    async def reverse_transfer(self, payment_intent_id: str, reversed_total_cents: int, payment_id: str) -> None: ...

    async def subscription_checkout(self, req: SubscriptionCheckout) -> str: ...

    async def billing_portal(self, customer_id: str, provider_id: str, return_to: str | None = None) -> str: ...

    async def parse_webhook(self, raw_body: bytes | str, signature: str | None) -> WebhookEvent: ...


_cached: dict[str, Any] | None = None

_forced: Processor | None = None


async def get_processor() -> Processor:
    if _forced is not None:
        return _forced
    mode = settings.payments_mode()
    global _cached
    if _cached is None or _cached["mode"] != mode:
        made: Processor = StripeProcessor() if mode == "stripe" else DevProcessor()
        _cached = {"mode": mode, "processor": made}
    return _cached["processor"]
