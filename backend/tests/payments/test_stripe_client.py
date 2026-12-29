import json
import threading
from datetime import UTC, datetime
from http.server import ThreadingHTTPServer
from types import SimpleNamespace

import pytest
import stripe

from app.core import settings
from app.domains.payments.service.stripe import StripeProcessor
from app.domains.payments.service.stripe_objects import card_error_intent, read_metadata
from tests.payments.test_stripe_wire import FakeStripe, _signed

KEY = "sk_test_x"
APP_URL = "http://example.test"


@pytest.fixture()
async def proc():
    settings.override({"STRIPE_SECRET_KEY": KEY, "STRIPE_WEBHOOK_SECRET": "whsec_test", "STRIPE_PRO_PRICE_ID": "price_pro_1", "APP_URL": APP_URL})
    FakeStripe.seen = []
    server = ThreadingHTTPServer(("127.0.0.1", 0), FakeStripe)
    settings.override(
        {
            "STRIPE_SECRET_KEY": KEY,
            "STRIPE_WEBHOOK_SECRET": "whsec_test",
            "STRIPE_PRO_PRICE_ID": "price_pro_1",
            "APP_URL": APP_URL,
            "STRIPE_API_BASE": f"http://127.0.0.1:{server.server_address[1]}",
        }
    )
    worker = threading.Thread(target=server.serve_forever, daemon=True)
    worker.start()
    try:
        yield StripeProcessor()
    finally:
        server.shutdown()
        settings.override(None)


def test_metadata_and_card_error_helpers() -> None:
    assert read_metadata(object()) == {}
    assert read_metadata({"a": 1}) == {}
    assert card_error_intent(Exception("nope")) is None

    class _Intent:
        id = "pi_9"

    class _Error:
        payment_intent = _Intent()

    assert card_error_intent(_Error()) == "pi_9"


async def test_lookup_open_and_mismatched(proc: StripeProcessor) -> None:
    assert await proc.lookup_checkout("cs_open_1", "pay_lead_3") == {"state": "open"}
    assert await proc.lookup_checkout("cs_pay_1", "pay_other") == {"state": "unknown"}
    assert await proc.lookup_checkout("cs_missing", "pay_lead_3") == {"state": "unknown"}


async def test_expire_only_fires_when_open(proc: StripeProcessor) -> None:
    before = len(FakeStripe.seen)
    await proc.expire_checkout("cs_pay_1")
    posts = [r for r in FakeStripe.seen[before:] if r["method"] == "POST"]
    assert posts == []
    await proc.expire_checkout("cs_open_1")
    assert [r["path"] for r in FakeStripe.seen[before:] if r["method"] == "POST"] == ["/v1/checkout/sessions/cs_open_1/expire"]


async def test_refund_and_reversal_skip_when_nothing_left(proc: StripeProcessor) -> None:
    before = len(FakeStripe.seen)
    await proc.refund("pi_400", 0, "pay_lead_1")
    await proc.reverse_transfer("pi_400", 0, "pay_lead_1")
    assert [r for r in FakeStripe.seen[before:] if r["method"] == "POST"] == []


async def test_webhook_edge_shapes(proc: StripeProcessor) -> None:
    async def parse(kind: str, obj: dict) -> dict:
        raw = json.dumps({"id": f"evt_{kind}", "object": "event", "type": kind, "data": {"object": obj}})
        return (await proc.parse_webhook(raw, _signed("whsec_test", raw)))["event"]

    assert await parse("charge.refunded", {"payment_intent": None, "amount_refunded": 10}) == {"type": "ignored"}
    assert await parse("charge.dispute.created", {"payment_intent": None}) == {"type": "ignored"}
    assert await parse("checkout.session.expired", {"metadata": {}}) == {"type": "ignored"}
    assert await parse("payment_intent.succeeded", {"id": "pi_1", "metadata": {}}) == {"type": "ignored"}
    assert await parse("customer.created", {}) == {"type": "ignored"}
    assert await parse("account.updated", {"id": "acct_200", "charges_enabled": True, "payouts_enabled": False}) == {
        "type": "account.updated",
        "accountId": "acct_200",
        "chargesEnabled": True,
        "payoutsEnabled": False,
    }
    assert await parse("charge.refunded", {"payment_intent": "pi_400", "amount_refunded": 5150}) == {
        "type": "payment.refunded",
        "paymentIntentId": "pi_400",
        "refundedCents": 5150,
    }
    assert await parse("charge.dispute.created", {"payment_intent": "pi_400"}) == {"type": "payment.disputed", "paymentIntentId": "pi_400"}


async def test_setup_session_completes_with_saved_card(proc: StripeProcessor) -> None:
    raw = json.dumps(
        {
            "id": "evt_setup",
            "object": "event",
            "type": "checkout.session.completed",
            "data": {"object": {"mode": "setup", "metadata": {"payment_id": "pay_lead_2"}, "setup_intent": "seti_500"}},
        }
    )
    assert await proc.parse_webhook(raw, _signed("whsec_test", raw)) == {
        "eventId": "evt_setup",
        "event": {"type": "checkout.completed", "paymentId": "pay_lead_2", "paymentIntentId": None, "sessionId": None, "card": {"id": "pm_600"}},
    }


async def test_subscription_events(proc: StripeProcessor) -> None:
    async def parse(kind: str, obj: dict) -> dict:
        raw = json.dumps({"id": f"evt_{kind}", "object": "event", "type": kind, "data": {"object": obj}})
        return (await proc.parse_webhook(raw, _signed("whsec_test", raw)))["event"]

    assert await parse("customer.subscription.updated", {"id": "sub_1", "metadata": {}}) == {"type": "ignored"}
    assert await parse(
        "customer.subscription.deleted",
        {"id": "sub_1", "status": "active", "metadata": {"provider_id": "pro_abc"}, "items": {"data": [{"current_period_end": 1798156800}]}},
    ) == {
        "type": "subscription.updated",
        "providerId": "pro_abc",
        "subscriptionId": "sub_1",
        "status": "canceled",
        "periodEnd": datetime.fromtimestamp(1798156800, UTC),
    }


async def test_charge_card_error_carries_intent(proc: StripeProcessor, monkeypatch) -> None:

    class _Intent:
        id = "pi_declined"

    async def fail_create(params: dict, opts: dict) -> object:
        error = stripe.CardError("Your card was declined.", param=None, code="card_declined", http_status=402, json_body={})
        error.payment_intent = _Intent()
        raise error

    monkeypatch.setattr(proc._client.v1.payment_intents, "create_async", fail_create)
    assert await proc.charge_off_session(
        {
            "paymentId": "pay_off_2",
            "customerId": "cus_100",
            "paymentMethodId": "pm_600",
            "description": "booking",
            "amountCents": 5000,
            "processingFeeCents": 0,
            "platformFeeCents": 0,
            "destinationAccountId": "acct_200",
        }
    ) == {"ok": False, "message": "Your card was declined.", "paymentIntentId": "pi_declined"}


async def test_lookup_expired_and_completed(proc: StripeProcessor) -> None:
    assert await proc.lookup_checkout("cs_exp_1", "pay_lead_4") == {"state": "expired"}
    done = await proc.lookup_checkout("cs_pay_1", "pay_lead_1")
    assert done["state"] == "completed"
    assert done["paymentIntentId"] == "pi_400"
    assert done["card"] == {"id": "pm_600"}


def test_metadata_to_dict_shape() -> None:

    obj = SimpleNamespace(metadata={"payment_id": "pay_1"}, to_dict=lambda: {"payment_id": "pay_1"})
    assert read_metadata(obj) == {"payment_id": "pay_1"}


async def test_existing_customer_skips_create(proc: StripeProcessor) -> None:

    before = len(FakeStripe.seen)
    assert await proc.ensure_customer({"id": "usr_1", "name": "A", "email": None, "phone": None, "customerId": "cus_100"}) == "cus_100"
    assert [r for r in FakeStripe.seen[before:] if r["method"] == "POST"] == []


async def test_charge_needs_attention(proc: StripeProcessor, monkeypatch) -> None:
    class _Intent:
        id = "pi_action"
        status = "requires_action"

    async def need_action(params: dict, opts: dict) -> object:
        return _Intent()

    monkeypatch.setattr(proc._client.v1.payment_intents, "create_async", need_action)
    assert await proc.charge_off_session(
        {
            "paymentId": "pay_off_3",
            "customerId": "cus_100",
            "paymentMethodId": "pm_600",
            "description": "booking",
            "amountCents": 5000,
            "processingFeeCents": 0,
            "platformFeeCents": 0,
            "destinationAccountId": "acct_200",
        }
    ) == {"ok": False, "message": "The card needs attention.", "paymentIntentId": "pi_action"}
