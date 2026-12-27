import base64
import io
import warnings
from uuid import uuid4

import httpx
import zxingcpp
from PIL import Image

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
    assert set(mine.json()) == {"receipts", "payments", "cardSaved", "nextCursor"}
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


async def test_coach_row_actions_carry_got_it_and_remind_confirms(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    person = await world.player()
    group = await world.lesson(teacher, priceCents=5000, methods=["cash"])
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    made = await api.post("/v1/bookings", headers={**await on_the_phone(person), "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"]})
    assert made.status_code == 201, made.text[:200]
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    ledger = (await api.get("/v1/money/ledger", headers=await on_the_phone(teacher))).json()
    [row] = [r for r in ledger["pending"] if r["ref"] == made.json()["booking"]["id"]]
    actions = {a["key"]: a for a in row["actions"]}
    assert actions["gotIt"]["confirm"].startswith("Received $50 from Maya in cash for Clinic, ")
    assert actions["remind"]["confirm"] == "Remind Maya about $50 for Clinic?"


async def _unpaid_booking(api: httpx.AsyncClient, teacher: dict, person: dict, method: str, methods: list[str]) -> tuple[str, str]:
    group = await world.lesson(teacher, priceCents=5000, methods=methods)
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    made = await api.post(
        "/v1/bookings", headers={**await on_the_phone(person), "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "method": method}
    )
    assert made.status_code == 201, made.text[:200]
    return made.json()["booking"]["id"], session["id"]


async def _coach_row_actions(api: httpx.AsyncClient, teacher: dict, booking_id: str) -> list[dict]:
    ledger = (await api.get("/v1/money/ledger", headers=await on_the_phone(teacher))).json()
    [row] = [r for r in ledger["pending"] if r["ref"] == booking_id]
    return row["actions"]


async def test_pre_lesson_bill_offers_remind(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    person = await world.player()
    booking_id, _ = await _unpaid_booking(api, teacher, person, "venmo", ["venmo", "cash"])
    assert "remind" in [a["key"] for a in await _coach_row_actions(api, teacher, booking_id)]


async def test_cash_bill_remind_only_after_session(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    person = await world.player()
    booking_id, session_id = await _unpaid_booking(api, teacher, person, "cash", ["cash"])
    assert "remind" not in [a["key"] for a in await _coach_row_actions(api, teacher, booking_id)]
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session_id])
    assert "remind" in [a["key"] for a in await _coach_row_actions(api, teacher, booking_id)]


async def test_second_manual_reminder_names_the_payer(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    person = await world.player()
    booking_id, session_id = await _unpaid_booking(api, teacher, person, "cash", ["cash"])
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session_id])
    coach = _new(await on_the_phone(teacher))
    first = await api.post("/v1/coach/money/reminders", headers=coach, json={"bookingId": booking_id})
    assert (first.status_code, first.json()["nextAllowedAt"]) == (200, None)
    ledger = (await api.get("/v1/money/ledger", headers=await on_the_phone(teacher))).json()
    [row] = [r for r in ledger["pending"] if r["ref"] == booking_id]
    assert (row["remindedText"], "remind" in [a["key"] for a in row["actions"]]) == ("Reminded · just now", False)
    again = await api.post("/v1/coach/money/reminders", headers=_new(await on_the_phone(teacher)), json={"bookingId": booking_id})
    assert refusal(again) == (409, "conflict", "already_reminded")
    assert again.json()["error"]["message"] == "You already reminded Maya about this payment."


async def test_auto_reminder_does_not_consume_the_manual_one(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    person = await world.player()
    booking_id, session_id = await _unpaid_booking(api, teacher, person, "cash", ["cash"])
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session_id])
    await _db.db.query("INSERT INTO payment_reminders (id, booking_id, kind, step) VALUES ('prm_auto_1', $1, 'auto', 1)", [booking_id])
    assert "remind" in [a["key"] for a in await _coach_row_actions(api, teacher, booking_id)]
    sent = await api.post("/v1/coach/money/reminders", headers=_new(await on_the_phone(teacher)), json={"bookingId": booking_id})
    assert sent.status_code == 200


async def test_planned_card_charge_is_a_scheduled_payer_row(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_sched', charges_enabled = true, payouts_enabled = true WHERE id = $1", [teacher["providerId"]]
    )
    person = await world.player()
    await _db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES ('pm_sched', $1, 'dev', 'visa', '4242', true)",
        [person["userId"]],
    )
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["card"], card_timing="after_session", audience="adults")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    made = await api.post(
        "/v1/bookings", headers={**await on_the_phone(person), "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "method": "card"}
    )
    assert made.status_code == 201, made.text[:200]
    booking_id = made.json()["booking"]["id"]
    mine = (await api.get("/v1/money/ledger", headers=await on_the_phone(person))).json()
    [row] = [r for r in mine["pending"] if r["ref"] == booking_id]
    assert (row["amountCents"], row["priceCents"], row["feeCents"]) == (-9300, 9000, 300)
    assert row["chargeAt"] is not None
    assert "pay" not in [a["key"] for a in row["actions"]] and "iPaid" not in [a["key"] for a in row["actions"]]
    theirs = (await api.get("/v1/money/ledger", headers=await on_the_phone(teacher))).json()
    [crow] = [r for r in theirs["pending"] if r["ref"] == booking_id]
    assert (crow["amountCents"], crow["priceCents"], crow["feeCents"]) == (9000, 9000, 300)
    assert crow["chargeAt"] is not None and crow["actions"] == []
    topay = (await api.get("/v1/payments/to-pay", headers=await on_the_phone(person))).json()
    assert (topay["totalCents"], topay["count"], topay["scheduledCents"]) == (0, 0, 9300)
    assert topay["title"] == "To pay · $93 more is scheduled"
    [item] = [i for i in topay["items"] if i.get("bookingId") == booking_id]
    assert (item["amountCents"], item["scheduled"]) == (9300, True) and item["chargeAt"] is not None


async def test_blocked_coach_cannot_remind(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    person = await world.player()
    booking_id, session_id = await _unpaid_booking(api, teacher, person, "cash", ["cash"])
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session_id])
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [teacher["userId"], person["userId"]])
    refused = await api.post("/v1/coach/money/reminders", headers=_new(await on_the_phone(teacher)), json={"bookingId": booking_id})
    assert refusal(refused) == (403, "forbidden", "blocked")
    assert refused.json()["error"]["message"] == "You can't send Maya a reminder. Nothing was sent."


async def test_blocked_coach_cannot_remind_order(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    person, parent_id, junior_id = await _family_with_two_players()
    group = await world.lesson(teacher, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    booking = await world.booked(person, session["id"], playerIds=[parent_id, junior_id])
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [teacher["userId"], person["userId"]])
    refused = await api.post("/v1/coach/money/reminders", headers=_new(await on_the_phone(teacher)), json={"orderId": booking["order"]["id"]})
    assert refusal(refused) == (403, "forbidden", "blocked")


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
    assert refusal(again) == (409, "conflict", "already_reminded")


async def _family_with_two_players() -> tuple[dict, str, str]:
    parent = await world.player("Parent Person")
    junior = await world.junior(parent, "Junior Person", world.current_year() - 10)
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
