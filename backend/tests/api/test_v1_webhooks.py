import hashlib
import hmac
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from uuid import uuid4

import httpx

from app.core import db as _db
from app.core import settings
from app.domains.payments.service.account import refresh_payout_status, start_payout_onboarding
from tests import world
from tests.api.people import on_the_phone

INTENT = {"id": "pi_400", "object": "payment_intent", "status": "succeeded", "amount": 5150, "payment_method": "pm_600"}
PM = {"id": "pm_600", "object": "payment_method", "card": {"brand": "visa", "last4": "4242"}}


class FakeStripe(BaseHTTPRequestHandler):
    def _send(self, obj: object) -> None:
        data = json.dumps(obj).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        path = self.path.split("?")[0]
        if path == "/v1/payment_intents/pi_400":
            return self._send(INTENT)
        if path == "/v1/payment_methods/pm_600":
            return self._send(PM)
        return self._send({"error": {"message": "no mock"}})

    def do_POST(self) -> None:
        path = self.path.split("?")[0]
        if path.endswith("/capture"):
            return self._send(INTENT)
        if path.endswith("/cancel"):
            return self._send({**INTENT, "status": "canceled"})
        return self._send({"error": {"message": "no mock"}})

    def log_message(self, *args: object) -> None:
        pass


def _signed(secret: str, raw: str) -> str:
    when = int(time.time())
    return f"t={when},v1={hmac.new(secret.encode(), f'{when}.{raw}'.encode(), hashlib.sha256).hexdigest()}"


def _event(event_id: str, kind: str, obj: dict[str, object]) -> str:
    return json.dumps({"id": event_id, "object": "event", "type": kind, "data": {"object": obj}})


async def _stripe() -> ThreadingHTTPServer:
    settings.override({"STRIPE_SECRET_KEY": "sk_test_x", "STRIPE_WEBHOOK_SECRET": "whsec_test", "STRIPE_API_BASE": None})
    server = ThreadingHTTPServer(("127.0.0.1", 0), FakeStripe)
    settings.override(
        {"STRIPE_SECRET_KEY": "sk_test_x", "STRIPE_WEBHOOK_SECRET": "whsec_test", "STRIPE_API_BASE": f"http://127.0.0.1:{server.server_address[1]}"}
    )
    worker = threading.Thread(target=server.serve_forever, daemon=True)
    worker.start()
    return server


async def _held_booking(api: httpx.AsyncClient) -> tuple[dict[str, str], dict[str, str], str]:
    teacher = await world.coach()
    assert teacher["providerId"] is not None
    await start_payout_onboarding(teacher["providerId"])
    await refresh_payout_status(_db.db, teacher["providerId"])
    group = await world.lesson(teacher, priceCents=5000, methods=["card"])
    person = await world.player()
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    made = await api.post(
        "/v1/bookings",
        headers={**await on_the_phone(person), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session["id"]},
    )
    assert made.status_code == 201, made.text[:200]
    booking = made.json()
    [pay] = await _db.db.query(
        "SELECT id, amount_cents AS cents, processing_fee_cents AS fee, checkout_session_id AS session FROM payments WHERE booking_id = $1",
        [booking["booking"]["id"]],
    )
    return teacher, person, booking["booking"]["id"], pay


async def _post(api: httpx.AsyncClient, raw: str) -> httpx.Response:
    return await api.post("/api/webhooks/stripe", content=raw.encode(), headers={"stripe-signature": _signed("whsec_test", raw)})


def _completed(event_id: str, pay: dict[str, str]) -> str:
    return _event(
        event_id,
        "checkout.session.completed",
        {"id": pay["session"], "object": "checkout.session", "mode": "payment", "metadata": {"payment_id": pay["id"]}, "payment_intent": "pi_400"},
    )


async def test_webhook_marks_card_payment_paid(api: httpx.AsyncClient) -> None:
    _, person, _, pay = await _held_booking(api)
    server = await _stripe()
    try:
        answer = await _post(api, _completed("evt_paid_1", pay))
        assert answer.json() == {"received": True, "result": "processed"}
        [row] = await _db.db.query(
            "SELECT status, amount_cents, processing_fee_cents, refunded_cents, payment_intent_id FROM payments WHERE id = $1",
            [pay["id"]],
        )
        assert (row["status"], row["amount_cents"], row["processing_fee_cents"], row["refunded_cents"], row["payment_intent_id"]) == (
            "succeeded",
            pay["cents"],
            pay["fee"],
            0,
            "pi_400",
        )
        [card] = await _db.db.query("SELECT id, brand, last4 FROM payment_methods WHERE user_id = $1", [person["userId"]])
        assert (card["id"], card["brand"], card["last4"]) == ("pm_600", None, None)
        mine = await api.get("/v1/payments", headers=await on_the_phone(person))
        [seen] = [p for p in mine.json()["payments"] if p["id"] == pay["id"]]
        assert (seen["status"], seen["amountCents"]) == ("succeeded", pay["cents"])
        assert mine.json()["receipts"] != []
    finally:
        server.shutdown()


async def test_webhook_paid_twice_counts_once(api: httpx.AsyncClient) -> None:
    _, _, _, pay = await _held_booking(api)
    server = await _stripe()
    try:
        raw = _completed("evt_twice_1", pay)
        assert (await _post(api, raw)).json()["result"] == "processed"
        assert (await _post(api, raw)).json()["result"] == "duplicate"
        [row] = await _db.db.query(
            "SELECT status, amount_cents, (SELECT count(*) FROM processed_events WHERE id = 'evt_twice_1') AS events FROM payments WHERE id = $1", [pay["id"]]
        )
        assert (row["status"], row["amount_cents"], row["events"]) == ("succeeded", pay["cents"], 1)
    finally:
        server.shutdown()


async def test_webhook_paid_after_hold_released(api: httpx.AsyncClient) -> None:
    _, person, bid, pay = await _held_booking(api)
    server = await _stripe()
    try:
        player = {**await on_the_phone(person), "Idempotency-Key": uuid4().hex}
        released = await api.post(f"/v1/bookings/{bid}/release-checkout", headers=player)
        assert released.json()["released"] is True
        assert (await _post(api, _completed("evt_late_1", pay))).json()["result"] == "processed"
        [row] = await _db.db.query("SELECT status, amount_cents FROM payments WHERE id = $1", [pay["id"]])
        assert (row["status"], row["amount_cents"]) == ("canceled", pay["cents"])
        mine = await api.get("/v1/payments", headers=player)
        assert [p["status"] for p in mine.json()["payments"] if p["id"] == pay["id"]] == ["canceled"]
    finally:
        server.shutdown()


async def test_webhook_refund_for_unknown_payment_changes_nothing(api: httpx.AsyncClient) -> None:
    _, _, _, pay = await _held_booking(api)
    server = await _stripe()
    try:
        raw = _event("evt_ref_1", "charge.refunded", {"id": "ch_700", "object": "charge", "payment_intent": "pi_nope", "amount_refunded": 5000})
        assert (await _post(api, raw)).json() == {"received": True, "result": "processed"}
        [row] = await _db.db.query("SELECT status, refunded_cents FROM payments WHERE id = $1", [pay["id"]])
        assert (row["status"], row["refunded_cents"]) == ("pending", 0)
        assert (await _db.db.query("SELECT count(*) AS n FROM refunds_due"))[0]["n"] == 0
    finally:
        server.shutdown()


async def test_webhook_dispute_marks_but_moves_no_cents(api: httpx.AsyncClient) -> None:
    _, _, bid, pay = await _held_booking(api)
    server = await _stripe()
    try:
        assert (await _post(api, _completed("evt_dis_1", pay))).json()["result"] == "processed"
        raw = _event("evt_dis_2", "charge.dispute.created", {"id": "dp_1", "object": "dispute", "payment_intent": "pi_400"})
        assert (await _post(api, raw)).json() == {"received": True, "result": "processed"}
        [row] = await _db.db.query("SELECT status, amount_cents, refunded_cents, disputed_at FROM payments WHERE id = $1", [pay["id"]])
        assert (row["status"], row["amount_cents"], row["refunded_cents"]) == ("disputed", pay["cents"], 0)
        assert row["disputed_at"] is not None
        [booking] = await _db.db.query("SELECT payment_status FROM bookings WHERE id = $1", [bid])
        assert booking["payment_status"] == "disputed"
        [notice] = await _db.db.query("SELECT kind FROM notifications WHERE kind = 'payment.disputed'")
        assert notice["kind"] == "payment.disputed"
    finally:
        server.shutdown()
