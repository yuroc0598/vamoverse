import hashlib
import hmac
import json
import threading
import time
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import ClassVar
from urllib.parse import parse_qsl, unquote

from app.core import settings
from app.domains.payments.service.stripe import API_VERSION, StripeProcessor

KEY = "sk_test_x"
APP_URL = "http://example.test"

CUSTOMER = {"id": "cus_100", "object": "customer"}
ACCOUNT = {"id": "acct_200", "object": "account", "charges_enabled": True, "payouts_enabled": False}
LINK = {"object": "account_link", "url": "https://connect.stripe.com/setup/s/link_300"}
SESSION_PAY = {
    "id": "cs_pay_1",
    "object": "checkout.session",
    "mode": "payment",
    "status": "complete",
    "payment_status": "paid",
    "url": "https://checkout.stripe.com/c/pay/cs_pay_1",
    "customer": "cus_100",
    "metadata": {"payment_id": "pay_lead_1"},
    "payment_intent": "pi_400",
}
SESSION_SETUP = {
    "id": "cs_setup_1",
    "object": "checkout.session",
    "mode": "setup",
    "status": "complete",
    "payment_status": "paid",
    "url": "https://checkout.stripe.com/c/setup/cs_setup_1",
    "customer": "cus_100",
    "metadata": {"payment_id": "pay_lead_2"},
    "setup_intent": "seti_500",
}
SESSION_OPEN = {
    "id": "cs_open_1",
    "object": "checkout.session",
    "mode": "payment",
    "status": "open",
    "payment_status": "unpaid",
    "url": "https://checkout.stripe.com/c/pay/cs_open_1",
    "customer": "cus_100",
    "metadata": {"payment_id": "pay_lead_3"},
    "payment_intent": "pi_400",
}
INTENT = {
    "id": "pi_400",
    "object": "payment_intent",
    "status": "succeeded",
    "amount": 5150,
    "metadata": {"payment_id": "pay_lead_1"},
    "payment_method": "pm_600",
    "latest_charge": "ch_700",
}
CHARGE = {"id": "ch_700", "object": "charge", "amount": 5150, "amount_refunded": 0, "transfer": "tr_800", "payment_intent": "pi_400"}
TRANSFER = {"id": "tr_800", "object": "transfer", "amount": 5000, "amount_reversed": 0}
PM = {"id": "pm_600", "object": "payment_method", "card": {"brand": "visa", "last4": "4242"}}
SETUP_INTENT = {"id": "seti_500", "object": "setup_intent", "payment_method": "pm_600"}
BANK = {"id": "ba_800", "object": "bank_account", "last4": "6789", "bank_name": "Test Bank"}
SESSION_EXPIRED = {
    "id": "cs_exp_1",
    "object": "checkout.session",
    "mode": "payment",
    "status": "expired",
    "payment_status": "unpaid",
    "customer": "cus_100",
    "metadata": {"payment_id": "pay_lead_4"},
    "payment_intent": "pi_400",
}
SESSIONS = {"cs_pay_1": SESSION_PAY, "cs_setup_1": SESSION_SETUP, "cs_open_1": SESSION_OPEN, "cs_exp_1": SESSION_EXPIRED}

AUTO = "auto"

TS_REQUESTS = [
    ("POST", "/v1/customers", "customer:usr_abc", {"email": "a@b.c", "metadata[user_id]": "usr_abc", "name": "Ann", "phone": "+1555"}),
    (
        "POST",
        "/v1/accounts",
        "account:pro_abc",
        {
            "business_profile[mcc]": "7997",
            "business_profile[product_description]": "Tennis lessons and paid hitting",
            "business_type": "individual",
            "capabilities[card_payments][requested]": "true",
            "capabilities[transfers][requested]": "true",
            "country": "US",
            "email": "c@d.e",
            "metadata[provider_id]": "pro_abc",
            "type": "express",
        },
    ),
    (
        "POST",
        "/v1/account_links",
        AUTO,
        {
            "account": "acct_200",
            "refresh_url": f"{APP_URL}/pay/return?status=done&to=%2Fsettings%2Fpayouts%3Frefresh%3D1",
            "return_url": f"{APP_URL}/pay/return?status=done&to=%2Fsettings%2Fpayouts%3Freturned%3D1",
            "type": "account_onboarding",
        },
    ),
    ("GET", "/v1/accounts/acct_200", None, None),
    (
        "POST",
        "/v1/checkout/sessions",
        "checkout:pay_lead_1",
        {
            "cancel_url": f"{APP_URL}/cancel",
            "customer": "cus_100",
            "expires_at": "1798156800",
            "line_items[0][price_data][currency]": "usd",
            "line_items[0][price_data][product_data][name]": "Kid A",
            "line_items[0][price_data][unit_amount]": "3000",
            "line_items[0][quantity]": "1",
            "line_items[1][price_data][currency]": "usd",
            "line_items[1][price_data][product_data][name]": "Kid B",
            "line_items[1][price_data][unit_amount]": "2000",
            "line_items[1][quantity]": "1",
            "line_items[2][price_data][currency]": "usd",
            "line_items[2][price_data][product_data][name]": "Card fee",
            "line_items[2][price_data][unit_amount]": "150",
            "line_items[2][quantity]": "1",
            "metadata[payment_id]": "pay_lead_1",
            "mode": "payment",
            "payment_intent_data[application_fee_amount]": "250",
            "payment_intent_data[capture_method]": "manual",
            "payment_intent_data[metadata][payment_id]": "pay_lead_1",
            "payment_intent_data[on_behalf_of]": "acct_200",
            "payment_intent_data[setup_future_usage]": "off_session",
            "payment_intent_data[transfer_data][destination]": "acct_200",
            "payment_method_types[0]": "card",
            "success_url": f"{APP_URL}/ok",
        },
    ),
    (
        "POST",
        "/v1/checkout/sessions",
        "checkout:pay_lead_2",
        {
            "cancel_url": f"{APP_URL}/cancel",
            "currency": "usd",
            "custom_text[submit][message]": "Save card for Alex Rivera Tennis",
            "customer": "cus_100",
            "expires_at": "1798156800",
            "metadata[payment_id]": "pay_lead_2",
            "mode": "setup",
            "payment_method_types[0]": "card",
            "setup_intent_data[description]": "Save card for Alex Rivera Tennis",
            "setup_intent_data[metadata][payment_id]": "pay_lead_2",
            "success_url": f"{APP_URL}/ok",
        },
    ),
    ("GET", "/v1/checkout/sessions/cs_open_1", None, None),
    ("POST", "/v1/checkout/sessions/cs_open_1/expire", AUTO, {}),
    ("GET", "/v1/checkout/sessions/cs_pay_1", None, None),
    ("GET", "/v1/payment_intents/pi_400", None, None),
    ("GET", "/v1/payment_methods/pm_600", None, None),
    ("GET", "/v1/checkout/sessions/cs_exp_1", None, None),
    (
        "POST",
        "/v1/payment_intents",
        "charge:pay_off_1",
        {
            "amount": "5150",
            "application_fee_amount": "250",
            "confirm": "true",
            "currency": "usd",
            "customer": "cus_100",
            "description": "booking (includes a processing fee)",
            "metadata[payment_id]": "pay_off_1",
            "off_session": "true",
            "on_behalf_of": "acct_200",
            "payment_method": "pm_600",
            "transfer_data[destination]": "acct_200",
        },
    ),
    ("GET", "/v1/payment_intents/pi_400", None, None, {"expand[0]": "latest_charge"}),
    ("GET", "/v1/charges/ch_700", None, None),
    ("POST", "/v1/refunds", "refund:pay_lead_1:from:0", {"amount": "5150", "payment_intent": "pi_400"}),
    ("GET", "/v1/payment_intents/pi_400", None, None, {"expand[0]": "latest_charge"}),
    ("GET", "/v1/charges/ch_700", None, None),
    ("GET", "/v1/transfers/tr_800", None, None),
    ("POST", "/v1/transfers/tr_800/reversals", "reverse:pay_lead_1:from:0", {"amount": "5000"}),
    (
        "POST",
        "/v1/checkout/sessions",
        AUTO,
        {
            "cancel_url": f"{APP_URL}/pay/return?status=cancelled&to=%2Fsettings%2Fpayouts",
            "customer": "cus_100",
            "line_items[0][price]": "price_pro_1",
            "line_items[0][quantity]": "1",
            "mode": "subscription",
            "payment_method_types[0]": "card",
            "subscription_data[metadata][provider_id]": "pro_abc",
            "success_url": f"{APP_URL}/pay/return?status=paid&to=%2Fsettings%2Fpayouts%3Fsubscribed%3D1",
        },
    ),
    (
        "POST",
        "/v1/billing_portal/sessions",
        AUTO,
        {"customer": "cus_100", "return_url": f"{APP_URL}/pay/return?status=done&to=%2Fsettings%2Fpayouts"},
    ),
    ("GET", "/v1/payment_intents/pi_400", None, None),
    ("GET", "/v1/payment_methods/pm_600", None, None),
    ("POST", "/v1/payment_intents/pi_400/capture", "capture:pay_lead_1", {}),
    ("POST", "/v1/payment_intents/pi_401/cancel", "release:pay_lead_2", {}),
    ("GET", "/v1/accounts/acct_200/external_accounts", None, {}, {"object": "bank_account", "limit": "1"}),
]


class FakeStripe(BaseHTTPRequestHandler):
    seen: ClassVar[list[dict]] = []

    def _record(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length).decode() if length else ""
        at, _, query = self.path.partition("?")
        FakeStripe.seen.append(
            {
                "method": self.command,
                "path": unquote(at),
                "auth": self.headers.get("Authorization"),
                "idem": self.headers.get("Idempotency-Key"),
                "version": self.headers.get("Stripe-Version"),
                "body": dict(parse_qsl(raw, keep_blank_values=True)),
                "query": dict(parse_qsl(query, keep_blank_values=True)),
            }
        )
        return raw

    def _send(self, obj, code=200):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self._record()
        path = self.path.split("?")[0]
        if path == "/v1/accounts/acct_200":
            return self._send(ACCOUNT)
        if path.startswith("/v1/checkout/sessions/"):
            return self._send(SESSIONS.get(path.rsplit("/", 1)[1], SESSION_OPEN))
        if path == "/v1/payment_intents/pi_400":
            return self._send(INTENT)
        if path == "/v1/payment_methods/pm_600":
            return self._send(PM)
        if path == "/v1/setup_intents/seti_500":
            return self._send(SETUP_INTENT)
        if path == "/v1/charges/ch_700":
            return self._send(CHARGE)
        if path == "/v1/transfers/tr_800":
            return self._send(TRANSFER)
        if path == "/v1/accounts/acct_200/external_accounts":
            return self._send({"object": "list", "data": [BANK]})
        return self._send({"error": {"message": "no mock"}}, 404)

    def do_POST(self):
        raw = self._record()
        path = self.path.split("?")[0]
        params = dict(parse_qsl(raw, keep_blank_values=True))
        if path == "/v1/customers":
            return self._send(CUSTOMER)
        if path == "/v1/accounts":
            return self._send(ACCOUNT)
        if path == "/v1/account_links":
            return self._send(LINK)
        if path == "/v1/checkout/sessions":
            if params.get("mode") == "setup":
                return self._send(SESSION_SETUP)
            if params.get("mode") == "subscription":
                return self._send({**SESSION_PAY, "id": "cs_sub_1", "mode": "subscription", "url": "https://checkout.stripe.com/c/sub/cs_sub_1"})
            return self._send(SESSION_PAY)
        if path.endswith("/expire"):
            found = dict(SESSIONS.get(path.split("/")[3], SESSION_OPEN))
            found["status"] = "expired"
            return self._send(found)
        if path == "/v1/payment_intents":
            return self._send(INTENT)
        if path == "/v1/refunds":
            return self._send({"id": "re_900", "object": "refund"})
        if path.endswith("/reversals"):
            return self._send({"id": "trr_901", "object": "transfer_reversal"})
        if path == "/v1/billing_portal/sessions":
            return self._send({"object": "billing_portal.session", "url": "https://billing.stripe.com/p/session/portal_1"})
        if path.endswith("/capture"):
            return self._send(INTENT)
        if path.endswith("/cancel"):
            return self._send({**INTENT, "status": "canceled"})
        return self._send({"error": {"message": "no mock"}}, 404)

    def log_message(self, *args):
        pass


def _signed(secret, raw):
    when = int(time.time())
    digest = hmac.new(secret.encode(), f"{when}.{raw}".encode(), hashlib.sha256).hexdigest()
    return f"t={when},v1={digest}"


async def test_stripe_sends_the_same_requests_as_typescript():
    settings.override({"STRIPE_SECRET_KEY": KEY, "STRIPE_WEBHOOK_SECRET": "whsec_test", "STRIPE_PRO_PRICE_ID": "price_pro_1", "APP_URL": APP_URL})
    FakeStripe.seen = []
    server = ThreadingHTTPServer(("127.0.0.1", 0), FakeStripe)
    port = server.server_address[1]
    settings.override(
        {
            "STRIPE_SECRET_KEY": KEY,
            "STRIPE_WEBHOOK_SECRET": "whsec_test",
            "STRIPE_PRO_PRICE_ID": "price_pro_1",
            "APP_URL": APP_URL,
            "STRIPE_API_BASE": f"http://127.0.0.1:{port}",
        }
    )
    worker = threading.Thread(target=server.serve_forever, daemon=True)
    worker.start()
    try:
        proc = StripeProcessor()
        expires_at = datetime(2026, 12, 25, 0, 0, 0, tzinfo=UTC)
        assert await proc.ensure_customer({"id": "usr_abc", "email": "a@b.c", "phone": "+1555", "name": "Ann", "customerId": None}) == "cus_100"
        assert await proc.create_connected_account({"id": "pro_abc", "email": "c@d.e"}) == "acct_200"
        await proc.onboarding_link("acct_200", "pro_abc")
        assert await proc.account_status("acct_200") == {"chargesEnabled": True, "payoutsEnabled": False}
        checkout = {
            "customerId": "cus_100",
            "description": "Lesson with Alex",
            "amountCents": 5000,
            "processingFeeCents": 150,
            "platformFeeCents": 100,
            "destinationAccountId": "acct_200",
            "successUrl": f"{APP_URL}/ok",
            "cancelUrl": f"{APP_URL}/cancel",
            "expiresAt": expires_at,
        }
        assert (
            await proc.create_checkout(
                {
                    **checkout,
                    "paymentId": "pay_lead_1",
                    "mode": "payment",
                    "items": [{"name": "Kid A", "amountCents": 3000}, {"name": "Kid B", "amountCents": 2000}],
                }
            )
        )["id"] == "cs_pay_1"
        assert (
            await proc.create_checkout(
                {
                    **checkout,
                    "paymentId": "pay_lead_2",
                    "mode": "setup",
                    "description": "Save card for Alex Rivera Tennis",
                    "amountCents": 0,
                    "processingFeeCents": 0,
                    "platformFeeCents": 0,
                }
            )
        )["id"] == "cs_setup_1"
        await proc.expire_checkout("cs_open_1")
        assert await proc.lookup_checkout("cs_pay_1", "pay_lead_1") == {
            "state": "completed",
            "paymentIntentId": "pi_400",
            "card": {"id": "pm_600"},
        }
        assert await proc.lookup_checkout("cs_exp_1", "pay_lead_4") == {"state": "expired"}
        assert await proc.charge_off_session(
            {
                "paymentId": "pay_off_1",
                "customerId": "cus_100",
                "paymentMethodId": "pm_600",
                "description": "booking",
                "amountCents": 5000,
                "processingFeeCents": 150,
                "platformFeeCents": 100,
                "destinationAccountId": "acct_200",
            }
        ) == {"ok": True, "paymentIntentId": "pi_400"}
        await proc.refund("pi_400", 5150, "pay_lead_1")
        await proc.reverse_transfer("pi_400", 5000, "pay_lead_1")
        await proc.subscription_checkout({"providerId": "pro_abc", "customerId": "cus_100"})
        await proc.billing_portal("cus_100", "pro_abc")
        completed = json.dumps(
            {
                "id": "evt_com",
                "object": "event",
                "type": "checkout.session.completed",
                "data": {"object": {"mode": "payment", "metadata": {"payment_id": "pay_lead_1"}, "payment_intent": "pi_400"}},
            }
        )
        assert await proc.parse_webhook(completed, _signed("whsec_test", completed)) == {
            "eventId": "evt_com",
            "event": {
                "type": "checkout.completed",
                "paymentId": "pay_lead_1",
                "paymentIntentId": "pi_400",
                "sessionId": None,
                "card": {"id": "pm_600"},
            },
        }
        await proc.capture_payment("pi_400", "pay_lead_1")
        await proc.release_payment("pi_401", "pay_lead_2")
        assert await proc.bank_account("acct_200") == {"last4": "6789", "bankName": "Test Bank"}
    finally:
        server.shutdown()
        settings.override(None)
    assert len(FakeStripe.seen) == len(TS_REQUESTS)
    for seen, (method, path, idem, body, *query) in zip(FakeStripe.seen, TS_REQUESTS, strict=True):
        assert (seen["method"], seen["path"]) == (method, path)
        assert seen["query"] == (query[0] if query else {})
        assert seen["auth"] == f"Bearer {KEY}"
        assert seen["version"] == API_VERSION
        if idem == AUTO:
            assert seen["idem"]
        elif idem is None:
            assert not seen["idem"]
        else:
            assert seen["idem"] == idem
        assert seen["body"] == (body or {})


async def test_webhook_signature_is_checked_on_the_raw_body():
    settings.override({"STRIPE_SECRET_KEY": KEY, "STRIPE_WEBHOOK_SECRET": "whsec_test", "APP_URL": APP_URL})
    try:
        proc = StripeProcessor()
        raw = json.dumps({"id": "evt_1", "object": "event", "type": "checkout.session.expired", "data": {"object": {"metadata": {"payment_id": "pay_1"}}}})
        parsed = await proc.parse_webhook(raw, _signed("whsec_test", raw))
        assert parsed == {"eventId": "evt_1", "event": {"type": "checkout.expired", "paymentId": "pay_1"}}
        tampered = raw.replace("pay_1", "pay_2")
        try:
            await proc.parse_webhook(tampered, _signed("whsec_test", raw))
        except Exception:
            pass
        else:
            raise AssertionError("tampered body accepted")
        try:
            await proc.parse_webhook(raw, "t=123,v1=deadbeef")
        except Exception:
            pass
        else:
            raise AssertionError("bad signature accepted")
    finally:
        settings.override(None)
