from __future__ import annotations

import re
from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.bookings.service.owed import enqueue_payment_reminders, reminder_time
from app.domains.settlement.service.settlement import apply_account_status
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people as _people
from tests.stories.money import notes


async def _owed_external(api: httpx.AsyncClient, methods: list[str] | None = None, price: int = 3500) -> tuple[dict, dict, dict, str, str]:
    teacher, coach = await _people.coach("Coach Alex")
    if methods and "card" in methods:
        await _people.connect_card(api, teacher)
    group = await world.lesson(teacher, kind="group", title="Clinic", capacity=4, methods=methods or ["cash"], priceCents=price)
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    maya = await world.player("Maya Chen")
    booked = await api.post(
        "/v1/bookings",
        headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session["id"], "method": "cash"},
    )
    assert booked.status_code == 201, booked.text[:300]
    booking_id = booked.json()["booking"]["id"]
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    return teacher, coach, maya, session["id"], booking_id


async def _pay_after_private(api: httpx.AsyncClient) -> tuple[dict, dict, dict, str, str]:
    teacher, coach = await _people.coach("Coach Alex")
    await _people.connect_card(api, teacher)
    group = await world.lesson(teacher, kind="private", title="Private", capacity=1, methods=["card"], cardTiming="after_session", priceCents=9000)
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    maya = await world.player("Maya Chen")
    booked = await api.post("/v1/bookings", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"]})
    assert booked.status_code == 201, booked.text[:300]
    assert booked.json()["checkoutUrl"]
    await _people.pay_checkout(api, booked.json()["checkoutUrl"])
    return teacher, coach, maya, session["id"], booked.json()["booking"]["id"]


async def test_owed_list_and_once_only(api: httpx.AsyncClient) -> None:
    _teacher, coach, maya, session_id, booking_id = await _owed_external(api)
    [row] = (await api.get("/v1/coach/money/summary", headers=coach)).json()["owed"]
    assert (row["bookingId"], row["amountCents"], row["canRemind"], row["remindersSent"], row["lastRemindedAt"], row["canPayByCard"]) == (
        booking_id,
        3500,
        True,
        0,
        None,
        False,
    )
    sent = await api.post("/v1/coach/money/reminders", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"bookingId": booking_id})
    assert sent.status_code == 200, sent.text[:300]
    assert sent.json()["remindedAt"] and sent.json()["nextAllowedAt"] is None
    [note] = await _db.db.query(
        "SELECT title, body, link FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder' ORDER BY created_at", [maya["userId"]]
    )
    assert re.match(r"^Payment reminder: Clinic on [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2}\s[AP]M$", note["title"]), note["title"]
    assert "$35" in note["body"]
    assert "Please pay Coach Alex." in note["body"]
    assert re.match(rf"^/b/{booking_id}\?t=", note["link"]), note["link"]
    assert refusal(await api.post("/v1/coach/money/reminders", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"bookingId": booking_id})) == (
        409,
        "conflict",
        "already_reminded",
    )
    [after] = (await api.get("/v1/coach/money/summary", headers=coach)).json()["owed"]
    assert (after["canRemind"], after["remindersSent"]) == (False, 1)
    roster = await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=coach)
    assert roster.status_code == 200, roster.text[:300]
    [entry] = [r for r in roster.json()["items"] if r.get("bookingId") == booking_id]
    assert entry["owedCents"] == 3500
    assert (entry["canRemind"], entry["actions"]["markPaid"], entry["actions"]["remind"], entry["actions"]["waive"], entry["actions"]["attendance"]) == (
        False,
        True,
        False,
        False,
        True,
    )


async def test_counts_people_not_rows(api: httpx.AsyncClient) -> None:
    teacher, coach, _m, _s, _b = await _owed_external(api)
    summary = (await api.get("/v1/coach/money/summary", headers=coach)).json()
    assert (summary["notPaidPlayers"], summary["notPaidTodo"], summary["notPaidTitle"]) == (1, "1 player hasn’t paid yet · $35", "Not paid yet · $35")
    assert teacher


async def test_refuses_nothing_owed_or_other_coach(api: httpx.AsyncClient) -> None:
    _teacher, coach, _maya, _session, booking_id = await _owed_external(api)
    _t2, coach2 = await _people.coach("Coach Bo")
    assert refusal(await api.post("/v1/coach/money/reminders", headers={**coach2, "Idempotency-Key": uuid4().hex}, json={"bookingId": booking_id}))[0:2] == (
        404,
        "not_found",
    )
    assert (await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    assert refusal(await api.post("/v1/coach/money/reminders", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"bookingId": booking_id})) == (
        409,
        "conflict",
        "nothing_owed",
    )


async def test_due_fee_balance_round_trip(api: httpx.AsyncClient) -> None:
    teacher, coach, maya, session_id, booking_id = await _pay_after_private(api)
    mine = await on_the_phone(maya)
    await _db.db.query("DELETE FROM payment_methods WHERE user_id = $1", [maya["userId"]])
    await _db.db.query("UPDATE sessions SET starts_at = now() + interval '2 hours', ends_at = now() + interval '3 hours' WHERE id = $1", [session_id])
    assert (await api.post(f"/v1/bookings/{booking_id}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    [row] = (await api.get("/v1/coach/money/summary", headers=coach)).json()["owed"]
    assert (row["bookingId"], row["amountCents"], row["paymentStatus"], row["canPayByCard"], row["canRemind"]) == (
        booking_id,
        4500,
        "due",
        True,
        True,
    )
    detail = await api.get(f"/v1/bookings/{booking_id}", headers=mine)
    assert (detail.json()["balanceDueCents"], detail.json()["canPayBalance"]) == (4500, True)
    first = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    second = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert second.json()["checkoutUrl"] == first.json()["checkoutUrl"]
    await _people.pay_checkout(api, first.json()["checkoutUrl"])
    paid = await _db.db.query(
        "SELECT purpose, amount_cents AS a, status FROM payments WHERE booking_id = $1 AND mode = 'checkout' AND purpose <> 'card_setup'", [booking_id]
    )
    assert [(p["purpose"], p["a"], p["status"]) for p in paid] == [("late_cancel_fee", 4500, "succeeded")]
    assert (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()["booking"]["paymentStatus"] == "paid"
    assert (await api.get("/v1/coach/money/summary", headers=coach)).json()["owed"] == []
    assert refusal(await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex}, json={}))[2] == "nothing_owed"
    assert teacher


async def test_late_balance_cancelled_if_marked_paid(api: httpx.AsyncClient) -> None:
    teacher, coach, maya, _session, booking_id = await _owed_external(api, ["card", "cash"])
    mine = await on_the_phone(maya)
    first = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert first.status_code == 200, first.text[:300]
    assert (await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    await _people.pay_checkout(api, first.json()["checkoutUrl"])
    [payment] = await _db.db.query("SELECT status, refunded_cents AS r FROM payments WHERE booking_id = $1 AND mode = 'checkout'", [booking_id])
    assert (payment["status"], payment["r"]) == ("canceled", 0)
    assert (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()["booking"]["paymentStatus"] == "paid_external"
    assert teacher


async def test_card_only_when_session_takes_card(api: httpx.AsyncClient) -> None:
    teacher, coach = await _people.coach("Coach Alex")
    await _people.connect_card(api, teacher)
    group = await world.lesson(teacher, kind="group", title="Clinic", capacity=4, methods=["cash"], priceCents=3500)
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    maya = await world.player("Maya Chen")
    booked = await api.post("/v1/bookings", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"]})
    assert booked.status_code == 201, booked.text[:300]
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    detail = await api.get(f"/v1/bookings/{booked.json()['booking']['id']}", headers=await on_the_phone(maya))
    assert (detail.json()["balanceDueCents"], detail.json()["canPayBalance"], detail.json()["payByCard"]) == (3500, False, None)
    assert coach


async def test_no_card_link_and_family_side_only(api: httpx.AsyncClient) -> None:
    teacher, coach, maya, _session, booking_id = await _owed_external(api)
    mine = await on_the_phone(maya)
    detail = await api.get(f"/v1/bookings/{booking_id}", headers=mine)
    assert (detail.json()["balanceDueCents"], detail.json()["canPayBalance"]) == (3500, False)
    assert (
        refusal(await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex}, json={}))[2]
        == "coach_cannot_take_cards"
    )
    assert refusal(await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**coach, "Idempotency-Key": uuid4().hex}, json={}))[0:2] == (
        403,
        "forbidden",
    )
    assert teacher


async def test_no_remind_while_auto_charge_pending(api: httpx.AsyncClient) -> None:
    teacher, coach, _maya, session_id, booking_id = await _pay_after_private(api)
    [acct] = await _db.db.query("SELECT stripe_account_id AS a FROM providers WHERE id = $1", [teacher["providerId"]])
    await apply_account_status(_db.db, acct["a"], False, False)
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [session_id])
    attended = await api.put(f"/v1/coach/bookings/{booking_id}/attendance", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"outcome": "attended"})
    assert attended.status_code == 200, attended.text[:300]
    [row] = (await api.get("/v1/coach/money/summary", headers=coach)).json()["owed"]
    assert (row["bookingId"], row["amountCents"], row["canRemind"], row["canPayByCard"]) == (booking_id, 9000, False, False)
    assert (
        refusal(await api.post("/v1/coach/money/reminders", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"bookingId": booking_id}))[2]
        == "nothing_owed"
    )
    [ends] = await _db.db.query(
        "SELECT s.ends_at AS e, o.timezone AS tz FROM bookings b JOIN sessions s ON s.id = b.session_id "
        "JOIN offerings o ON o.id = b.offering_id WHERE b.id = $1",
        [booking_id],
    )
    assert await enqueue_payment_reminders(_db.db, reminder_time(ends["e"], ends["tz"], 0)) == 0


async def test_auto_reminder_goes_to_parent(api: httpx.AsyncClient) -> None:
    teacher, coach = await _people.coach("Coach Alex")
    group = await world.lesson(teacher, kind="group", title="Clinic", capacity=4, methods=["cash"], priceCents=3000, audience="juniors")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    dave = await world.player("Dave Kim")
    [kai] = await _people.kids(dave, ("Kai",))
    mine = await on_the_phone(dave)
    booked = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "playerIds": [kai["id"]]})
    assert booked.status_code == 201, booked.text[:300]
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    [ends] = await _db.db.query(
        "SELECT s.ends_at AS e, o.timezone AS tz FROM bookings b JOIN sessions s ON s.id = b.session_id "
        "JOIN offerings o ON o.id = b.offering_id WHERE b.id = $1",
        [booked.json()["booking"]["id"]],
    )
    assert await enqueue_payment_reminders(_db.db, reminder_time(ends["e"], ends["tz"], 0)) == 1
    [note] = await notes(dave["userId"], "payment.reminder")
    assert re.match(r"^Kai Kim · ", note["body"]), note["body"]
    assert coach
