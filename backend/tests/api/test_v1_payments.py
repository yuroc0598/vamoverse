import base64
import io
import warnings
from uuid import uuid4

import httpx
import zxingcpp
from PIL import Image

from app.core import clock
from app.core import db as _db
from app.domains.payments.service.order_reminder import remind_to_pay
from tests import world
from tests.api.people import on_the_phone, refusal

QUOTES = "/v1/quotes"


def _venmo_qr_png() -> str:
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        barcode = zxingcpp.create_barcode("https://venmo.com/alex-tennis", zxingcpp.BarcodeFormat.QRCode)
        image = zxingcpp.write_barcode_to_image(barcode, scale=6)
    view = memoryview(image)
    png = Image.frombytes("L", (view.shape[1], view.shape[0]), bytes(view))
    buf = io.BytesIO()
    png.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode()


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def test_phone_prices_a_lesson(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    group = await world.lesson(teacher, priceCents=5000, methods=["cash"])
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    quoted = await api.post(QUOTES, json={"sessionId": session["id"]})
    assert quoted.status_code == 200
    body = quoted.json()
    assert (body["totalCents"], body["feeText"], body["players"], body["ask"]) == (5000, None, [], None)
    missing = await api.post(QUOTES, json={})
    assert refusal(missing) == (400, "bad_request", "target_required")


async def test_quote_is_public_but_honest(api: httpx.AsyncClient) -> None:
    assert (await api.post(QUOTES, json={"eventId": "evt_nope"})).status_code == 404
    teacher = await world.coach()
    group = await world.lesson(teacher, priceCents=5000, methods=["cash"])
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    assert (await api.post(QUOTES, json={"sessionId": session["id"], "entries": []})).status_code == 200
    player = _new(await on_the_phone(await world.player()))
    bad_snapshot = await api.post("/v1/orders/ord_nope/mark-paid", headers=player, json={"ledgerSnapshot": "zzz"})
    assert bad_snapshot.status_code == 422


async def test_orders_and_release_refuse_strangers(api: httpx.AsyncClient) -> None:
    assert (await api.post("/v1/orders/ord_nope/mark-sent", json={"method": "venmo"})).status_code == 401
    player = _new(await on_the_phone(await world.player()))
    assert (await api.post("/v1/orders/ord_nope/mark-sent", headers=player, json={"method": "venmo"})).status_code == 404
    assert (await api.post("/v1/orders/ord_nope/mark-paid", headers=player, json={})).status_code == 404
    assert (await api.post("/v1/orders/ord_nope/pay-by-card", headers=player)).status_code == 404
    assert (await api.post("/v1/bookings/bkg_nope/release-checkout", headers=player)).status_code == 404
    assert (await api.post("/v1/registrations/reg_nope/release-checkout", headers=player)).status_code == 404


async def test_money_lists_and_messages(api: httpx.AsyncClient) -> None:
    player = _new(await on_the_phone(await world.player()))
    mine = await api.get("/v1/payments", headers=player)
    assert mine.status_code == 200
    assert set(mine.json()) == {"receipts", "payments", "card", "nextCursor"}
    assert (await api.get("/v1/payments/to-pay", headers=player)).status_code == 200
    ledger = await api.get("/v1/money/ledger", headers=player)
    assert ledger.status_code == 200
    assert set(ledger.json()) == {"timezone", "pendingCount", "pendingIncomplete", "pending", "completed", "nextBefore", "nextCursor"}
    assert (await api.post("/v1/money/messages", headers=player, json={"messageRef": "bad"})).status_code == 404
    assert (await api.post("/v1/money/refunds/rfd_nope/got-it", headers=player)).status_code == 404


async def test_coach_money_and_setup(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    coach = _new(await on_the_phone(teacher))
    assert (await api.get("/v1/coach/money/summary", headers=coach)).status_code == 200
    payer = await world.player("Paying Person")
    await _db.db.query(
        """INSERT INTO payments (id, provider_id, payer_user_id, purpose, amount_cents, mode, status, processor, idempotency_key)
           VALUES ('pay_recent', $1, $2, 'booking', 4000, 'checkout', 'succeeded', 'dev', 'recent')""",
        [teacher["providerId"], payer["userId"]],
    )
    [recent] = (await api.get("/v1/coach/money/summary", headers=coach)).json()["recent"]
    assert (recent["id"], recent["payerName"], recent["playerId"]) == ("pay_recent", "Paying Person", None)
    assert (await api.get("/v1/coach/money/months/2026-11", headers=coach)).status_code == 200
    month_csv = await api.get("/v1/coach/money/months/2026-11/csv", headers=coach)
    assert month_csv.status_code == 200
    assert month_csv.json()["filename"] == "vamoverse-2026-11.csv"
    assert (await api.get("/v1/coach/pay-methods", headers=coach)).status_code == 200
    updated = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis"})
    assert updated.status_code == 200
    assert updated.json()["venmoHandle"] == "alex-tennis"
    assert (await api.get("/v1/coach/plan", headers=coach)).status_code == 200
    player = _new(await on_the_phone(await world.player()))
    assert (await api.get("/v1/coach/money/summary", headers=player)).status_code == 403
    assert (await api.post("/v1/coach/money/reminders", headers=coach, json={})).status_code == 422


async def test_coach_reminds_from_either_side(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    person = await world.player()
    bids = []
    for _ in range(2):
        group = await world.lesson(teacher, priceCents=5000, methods=["cash"])
        [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
        made = await api.post("/v1/bookings", headers={**await on_the_phone(person), "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"]})
        assert made.status_code == 201, made.text[:200]
        bids.append(made.json()["booking"]["id"])
        await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    coach = _new(await on_the_phone(teacher))
    first = await api.post("/v1/coach/money/reminders", headers=coach, json={"bookingId": bids[0]})
    assert first.status_code == 200
    assert set(first.json()) == {"remindedAt", "nextAllowedAt"}
    old = await remind_to_pay(teacher, booking_id=bids[1])
    assert set(old) == {"remindedAt", "nextAllowedAt"}
    again = await api.post("/v1/coach/money/reminders", headers=_new(await on_the_phone(teacher)), json={"bookingId": bids[0]})
    assert refusal(again)[0:2] == (409, "conflict")


async def _family_with_two_players() -> tuple[dict, str, str]:
    parent = await world.player("Parent Person")
    junior = await world.junior(parent, "Junior Person", clock.now().year - 10)
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [junior["id"]])
    [mine] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    return parent, mine["id"], junior["id"]


async def test_order_sent_paid_and_messaged(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = _new(await on_the_phone(teacher))
    handle = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis"})
    assert handle.status_code == 200
    uploaded = await api.put(
        "/v1/coach/pay-methods/venmo/qr", headers=_new(await on_the_phone(teacher)), json={"contentType": "image/png", "data": _venmo_qr_png()}
    )
    assert uploaded.status_code == 200
    assert uploaded.json()["venmoQr"] == "https://venmo.com/alex-tennis"

    group = await world.lesson(teacher, priceCents=5000, methods=["venmo"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    person, parent_id, junior_id = await _family_with_two_players()
    booking = await world.booked(person, session["id"], playerIds=[parent_id, junior_id])
    assert booking["order"]["totalCents"] == 10000
    oid = booking["order"]["id"]

    sent = await api.post(f"/v1/orders/{oid}/mark-sent", headers=_new(await on_the_phone(person)), json={"method": "venmo"})
    assert sent.status_code == 200
    assert sent.json()["order"]["totalCents"] == 10000
    paid = await api.post(f"/v1/orders/{oid}/mark-paid", headers=_new(await on_the_phone(teacher)), json={})
    assert paid.status_code == 200
    assert paid.json()["order"]["totalCents"] == 10000

    ledger = await api.get("/v1/money/ledger", headers=_new(await on_the_phone(person)), params={"messageRefs": "true"})
    assert ledger.status_code == 200
    refs = [row["messageRef"] for month in ledger.json()["completed"] for row in month["rows"] if row.get("messageRef")]
    assert refs, "a paid order leaves a row the family can message about"
    said = await api.post("/v1/money/messages", headers=_new(await on_the_phone(person)), json={"messageRef": refs[0]})
    assert said.status_code == 200
    assert said.json()["threadId"]

    cleared = await api.delete("/v1/coach/pay-methods/venmo/qr", headers=_new(await on_the_phone(teacher)))
    assert cleared.status_code == 200
    assert cleared.json()["venmoQr"] is None


async def test_claim_answered_and_refund_confirmed(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    await api.patch("/v1/coach/pay-methods", headers=_new(await on_the_phone(teacher)), json={"venmoHandle": "alex-tennis"})
    person = await world.player()
    group = await world.lesson(teacher, priceCents=5000, methods=["venmo"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    booking = await world.booked(person, session["id"])
    bid = booking["booking"]["id"]
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=_new(await on_the_phone(person)), json={"method": "venmo"})
    assert sent.status_code == 200
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    missed = {"outcome": "no_show", "waiveFee": True}
    assert (await api.put(f"/v1/coach/bookings/{bid}/attendance", headers=await on_the_phone(teacher), json=missed)).status_code == 200
    [check] = await _db.db.query("SELECT id, claim_cents, back_cents FROM claim_checks WHERE booking_id = $1 AND answered_at IS NULL", [bid])
    assert check["claim_cents"] == 5000

    answered = await api.post(f"/v1/coach/money/checks/{check['id']}/answer", headers=_new(await on_the_phone(teacher)), json={"got": True})
    assert answered.status_code == 200
    assert answered.json()["message"]
    [refund] = await _db.db.query("SELECT id, amount_cents, sent_at FROM refunds_due WHERE booking_id = $1", [bid])
    assert (refund["amount_cents"], refund["sent_at"]) == (check["back_cents"], None)
    assert (await api.post(f"/v1/coach/bookings/{bid}/refund-sent", headers=_new(await on_the_phone(teacher)), json={})).status_code == 200
    got_it = await api.post(f"/v1/money/refunds/{refund['id']}/got-it", headers=_new(await on_the_phone(person)))
    assert got_it.status_code == 200
    assert got_it.json() == {"acknowledged": True}


async def test_card_order_and_registration_release(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = _new(await on_the_phone(teacher))
    assert (await api.post("/v1/coach/payouts/connect", headers=coach)).status_code == 200
    refreshed = await api.post("/v1/coach/payouts/refresh", headers=_new(await on_the_phone(teacher)))
    assert refreshed.status_code == 200

    await api.patch("/v1/coach/pay-methods", headers=_new(await on_the_phone(teacher)), json={"venmoHandle": "alex-tennis"})
    person, parent_id, junior_id = await _family_with_two_players()
    group = await world.lesson(teacher, priceCents=5000, methods=["card", "venmo"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    booking = await world.booked(person, session["id"], playerIds=[parent_id, junior_id], method="venmo")
    assert booking["order"]["totalCents"] == 10000
    oid = booking["order"]["id"]
    checkout = await api.post(f"/v1/orders/{oid}/pay-by-card", headers=_new(await on_the_phone(person)))
    assert checkout.status_code == 200
    assert checkout.json()["checkoutUrl"].startswith("http")
    [due] = await _db.db.query("SELECT sum(amount_cents) AS total FROM payments WHERE order_id = $1 AND status = 'pending'", [oid])
    assert due["total"] == 10000

    camp = await world.camp(teacher, methods=["card"], options=[{"label": "Whole camp", "priceCents": 5000}])
    signed = await world.registered(person, camp)
    released = await api.post(f"/v1/registrations/{signed['registration']['id']}/release-checkout", headers=_new(await on_the_phone(person)))
    assert released.status_code == 200
    assert released.json()["released"] is True
