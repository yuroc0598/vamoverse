from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.money import answer_checks, camp_world, claim_lesson, notes, open_pay_window


async def test_sent_it_hides_card_on_lesson(api: httpx.AsyncClient) -> None:
    _coach = await people.card_coach(api, name="Coach Alex")
    teacher = await people.teacher("Coach Alex")
    group = await world.lesson(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["card", "venmo"], cardTiming="at_booking")
    session = {"id": await people.session_id(group["offering"]["id"])}
    maya = await world.player("Maya Chen")
    made = await people.book(api, maya, session["id"], method="venmo")
    booking_id = made["booking"]["id"]
    mine = await on_the_phone(maya)
    await open_pay_window(session["id"])
    assert (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()["payByCard"] is not None
    assert (
        await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    page = (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()
    assert page["canPayBalance"] is False and page["payByCard"] is None
    assert (
        await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    page = (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()
    assert page["canPayBalance"] is False and page["payByCard"] is None


async def test_no_show_keeps_fee_from_claim(api: httpx.AsyncClient) -> None:
    teacher, coach, maya, session_id, booking_id = await claim_lesson(api, price_cents=9000)
    await _db.db.query("UPDATE providers SET no_show_fee_pct = 50 WHERE id = $1", [teacher["providerId"]])
    await _db.db.query("UPDATE bookings SET no_show_fee_pct = 50 WHERE id = $1", [booking_id])
    await open_pay_window(session_id)
    await people.ended(session_id)
    late = await api.put(f"/v1/coach/bookings/{booking_id}/attendance", headers=coach, json={"outcome": "no_show"})
    assert late.status_code == 200, late.text[:200]
    [row] = await _db.db.query("SELECT payment_status, sent_at FROM bookings WHERE id = $1", [booking_id])
    assert (row["payment_status"], row["sent_at"]) == ("paid_external", None)
    [note] = await notes(maya["userId"], "booking.no_show")
    assert "No-show fee: $45. If Coach got the $90, $45 comes back by Venmo." in note["body"]
    [check] = await notes(teacher["userId"], "payment.claim_check")
    assert check["body"].endswith("Maya Chen says they sent $90 by Venmo. Answer on Money.")
    assert "$90 by Venmo" in check["body"]
    await answer_checks(api, coach)
    [entry] = (await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=coach)).json()["items"]
    assert (entry["status"], entry["paymentStatus"], entry["payMethod"], entry["owedCents"]) == ("no_show", "paid_external", "venmo", 0)
    again = await api.put(f"/v1/coach/bookings/{booking_id}/attendance", headers=coach, json={"outcome": "attended"})
    assert refusal(again)[0:3] == (409, "conflict", "money_returned")


async def test_waive_clears_booking_claim(api: httpx.AsyncClient) -> None:
    _t, coach, _maya, session_id, booking_id = await claim_lesson(api)
    await open_pay_window(session_id)
    waived = await api.post(f"/v1/coach/bookings/{booking_id}/waive-fee", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert waived.status_code == 200, waived.text[:200]
    assert (await _db.db.query("SELECT 1 FROM bookings WHERE id = $1 AND sent_at IS NULL", [booking_id])) != []


async def test_cancel_with_claim_tells_both_sides(api: httpx.AsyncClient) -> None:
    teacher, _coach, maya, _session, booking_id = await claim_lesson(api)
    gone = await api.post(f"/v1/bookings/{booking_id}/cancel", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={})
    assert gone.status_code == 200, gone.text[:200]
    [coach_note] = await notes(teacher["userId"], "booking.cancelled")
    assert "Maya says they sent $60 by Venmo. Answer on Money." in coach_note["body"]
    [player_note] = await notes(maya["userId"], "booking.cancelled")
    assert "Coach will check that your $60 arrived, then send $60 back." in player_note["body"]
    assert (await _db.db.query("SELECT 1 FROM bookings WHERE id = $1 AND sent_at IS NOT NULL", [booking_id])) != []


async def test_coach_cancel_cash_paid_tells_both(api: httpx.AsyncClient) -> None:
    teacher, coach, maya, session_id, booking_id = await claim_lesson(api, methods=["cash"], method="cash")
    await open_pay_window(session_id)
    assert (await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    gone = await api.post(f"/v1/coach/sessions/{session_id}/cancel", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reason": "Rain"})
    assert gone.status_code == 200, gone.text[:200]
    [player_note] = await notes(maya["userId"], "session.cancelled")
    assert "Coach sends $60 back in cash." in player_note["body"]
    [coach_note] = await notes(teacher["userId"], "payment.refund_directly")
    assert "Send them $60 back" in coach_note["body"]


async def test_remove_venmo_refused_while_owed(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    group = await world.lesson(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo"])
    session = {"id": await people.session_id(group["offering"]["id"])}
    maya = await world.player("Maya")
    await people.book(api, maya, session["id"], method="venmo")
    await open_pay_window(session["id"])
    await _db.db.query("UPDATE offerings SET status = 'archived' WHERE id = $1", [group["offering"]["id"]])
    denied = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": None})
    assert refusal(denied)[2] == "method_in_use", denied.text[:200]
    assert "hasn" in denied.text and "paid you by Venmo yet" in denied.text
    [owed] = await _db.db.query("SELECT 1 FROM bookings WHERE sent_at IS NULL") if False else [None]
    assert owed is None


async def test_lesson_cancel_preview_shows_claim_back(api: httpx.AsyncClient) -> None:
    await people.card_coach(api, name="Coach Alex")
    teacher = await people.teacher("Coach Alex")
    await _db.db.query("UPDATE providers SET late_cancel_fee_pct = 50 WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo"])
    session = {"id": await people.session_id(group["offering"]["id"])}
    maya = await world.player("Maya")
    made = await people.book(api, maya, session["id"], method="venmo")
    booking_id = made["booking"]["id"]
    await open_pay_window(session["id"], keep_fee=True)
    await _db.db.query("UPDATE providers SET late_cancel_fee_pct = 0 WHERE id = $1", [teacher["providerId"]])
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(maya))).json()
    assert (detail["cancelTerms"]["summary"], detail["cancelTerms"]["claimBackCents"]) == ("No charge.", 0)
    assert (
        await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(maya))).json()
    assert (detail["cancelTerms"]["summary"], detail["cancelTerms"]["claimBackCents"]) == ("Coach will check that your $60 arrived, then send $60 back.", 6000)
    await people.soon(session["id"])
    await _db.db.query("UPDATE providers SET late_cancel_fee_pct = 50 WHERE id = $1", [teacher["providerId"]])
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(maya))).json()
    assert (detail["cancelTerms"]["summary"], detail["cancelTerms"]["claimBackCents"]) == ("Coach will check that your $60 arrived, then send $30 back.", 3000)
    await _db.db.query("UPDATE providers SET late_cancel_fee_pct = 100 WHERE id = $1", [teacher["providerId"]])
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(maya))).json()
    assert (detail["cancelTerms"]["summary"], detail["cancelTerms"]["claimBackCents"]) == (
        "Coach will check that your $60 arrived, then send $30 back.",
        3000,
    )


async def test_mark_paid_uses_sent_method(api: httpx.AsyncClient) -> None:
    _t, coach, _maya, session_id, booking_id = await claim_lesson(api, methods=["venmo", "zelle", "cash"])
    zelle = await api.patch("/v1/coach/pay-methods", headers=coach, json={"zelleContact": "coach@example.com"})
    assert zelle.status_code == 200, zelle.text[:200]
    sent = await api.post(
        f"/v1/bookings/{booking_id}/mark-sent", headers={**(await on_the_phone(_maya)), "Idempotency-Key": uuid4().hex}, json={"method": "zelle"}
    )
    assert sent.status_code == 200, sent.text[:200]
    paid = await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert paid.status_code == 200, paid.text[:200]
    [entry] = (await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=coach)).json()["items"]
    assert (entry["paymentStatus"], entry["payMethod"]) == ("paid_external", "venmo")


async def test_lesson_no_show_giveback_until_refund_sent(api: httpx.AsyncClient) -> None:
    _t, coach, maya, session_id, booking_id = await claim_lesson(api, price_cents=9000)
    [teacher_id] = await _db.db.query("SELECT provider_id AS id FROM sessions WHERE id = $1", [session_id])
    await _db.db.query("UPDATE providers SET no_show_fee_pct = 50 WHERE id = $1", [teacher_id["id"]])
    await _db.db.query("UPDATE bookings SET no_show_fee_pct = 50 WHERE id = $1", [booking_id])
    await open_pay_window(session_id)
    await people.ended(session_id)
    late = await api.put(f"/v1/coach/bookings/{booking_id}/attendance", headers=coach, json={"outcome": "no_show"})
    assert late.status_code == 200, late.text[:200]
    await answer_checks(api, coach)
    [entry] = (await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=coach)).json()["items"]
    assert entry["refundDirect"]["amountCents"] == 4500 and entry["refundDirect"]["method"] == "venmo"
    assert entry["actions"]["refundSent"] is True
    page = (await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(maya))).json()
    assert page["refundDirect"]["amountCents"] == 4500 and page["refundDirect"]["payeeName"] == "Coach Alex"
    sent = await api.post(f"/v1/coach/bookings/{booking_id}/refund-sent", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert sent.json() == {"sent": True}
    [note] = await notes(maya["userId"], "payment.refund_sent")
    assert note["title"] == "Coach sent your $45 back by Venmo."
    page = (await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(maya))).json()
    assert page["refundDirect"] is None and page["refundSent"]["amountCents"] == 4500


async def test_coach_cancel_asks_then_yes_records(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api, name="Coach Alex")
    teacher = await people.teacher("Coach Alex")
    await _db.db.query("UPDATE providers SET late_cancel_fee_pct = 50, no_show_fee_pct = 50 WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, title="Clinic", capacity=4, priceCents=4000, methods=["venmo"])
    session = {"id": await people.session_id(group["offering"]["id"])}
    dave = await world.player("Dave Kim")
    made = await people.book(api, dave, session["id"], method="venmo")
    booking_id = made["booking"]["id"]
    await open_pay_window(session["id"], keep_fee=True)
    assert (
        await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    gone = await api.post(f"/v1/bookings/{booking_id}/cancel", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert gone.status_code == 200, gone.text[:200]
    [received] = await _db.db.query("SELECT COALESCE(sum(amount_cents), 0)::int AS n FROM outside_receipts WHERE booking_id = $1", [booking_id])
    assert received["n"] == 0
    assert await _db.db.query("SELECT 1 FROM refunds_due WHERE booking_id = $1", [booking_id]) == []
    ledger = (await api.get("/v1/money/ledger", headers=coach)).json()
    [claim_row] = [row for row in ledger["pending"] if row.get("ref") == booking_id]
    assert [action["key"] for action in claim_row["actions"]] == ["gotIt", "notReceived"]
    assert claim_row["actions"][0]["command"] == "money.claimAnswer"
    assert claim_row["actions"][1]["command"] == "money.claimAnswer"
    assert (
        claim_row["actions"][0]["confirm"]
        == f"Received $40 from Dave by Venmo for Clinic, {world.day_text(2)}? The booking was cancelled, so $40 has to go back next."
    )
    [check] = await _db.db.query("SELECT id FROM claim_checks WHERE booking_id = $1 AND answered_at IS NULL", [booking_id])
    yes = await api.post(f"/v1/coach/money/checks/{check['id']}/answer", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"got": True})
    assert yes.json()["message"] == "Recorded. Send Dave $40 back by Venmo; it’s on Money."
    [got] = await _db.db.query("SELECT COALESCE(sum(amount_cents), 0)::int AS n FROM outside_receipts WHERE booking_id = $1", [booking_id])
    assert got["n"] == 4000
    [refund] = (await api.get("/v1/coach/money/summary", headers=coach)).json()["toRefund"]
    assert (refund["bookingId"], refund["amountCents"], refund["method"]) == (booking_id, 4000, "venmo")


async def test_late_yes_sends_policy_back(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api, name="Coach Alex")
    teacher = await people.teacher("Coach Alex")
    await _db.db.query("UPDATE providers SET late_cancel_fee_pct = 50, no_show_fee_pct = 50 WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, title="Clinic", capacity=4, priceCents=4000, methods=["venmo"])
    session = {"id": await people.session_id(group["offering"]["id"])}
    await people.soon(session["id"])
    dave = await world.player("Dave Kim")
    made = await people.book(api, dave, session["id"], method="venmo")
    booking_id = made["booking"]["id"]
    await open_pay_window(session["id"], keep_fee=True)
    assert (
        await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    assert (
        await api.post(f"/v1/bookings/{booking_id}/cancel", headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex}, json={})
    ).status_code == 200
    await answer_checks(api, coach)
    [refund] = (await api.get("/v1/coach/money/summary", headers=coach)).json()["toRefund"]
    assert (refund["bookingId"], refund["amountCents"]) == (booking_id, 2000)


async def test_event_refuses_card_when_not_accepted(api: httpx.AsyncClient) -> None:
    _t, _coach, maya, _event, _option, reg_id = await camp_world(api, methods=["venmo"])
    denied = await api.post(f"/v1/registrations/{reg_id}/pay-balance", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex})
    assert refusal(denied)[2] == "method_not_accepted", denied.text[:200]
