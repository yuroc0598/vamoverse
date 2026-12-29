import re

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help
from tests.stories.coach_worlds import camp_with_two_groups, coach_who_takes_cash, student_series


async def _owed(api: httpx.AsyncClient) -> dict:
    teacher, headers = await coach_who_takes_cash(api)
    match = await help.series(teacher, title="Junior Development", capacity=4, priceCents=3500, methods=["cash", "venmo"], startDate=world.in_days(3))
    maya, _ = await help.player("Maya Chen")
    made = await help.book(api, maya, match, method="venmo")
    await help.soon(match)
    return {"teacher": teacher, "headers": headers, "maya": maya, "session": match, "booking": made["booking"]["id"]}


async def _paid_lesson(api: httpx.AsyncClient) -> dict:
    teacher, headers = await coach_who_takes_cash(api)
    await help.pay_methods(api, headers)
    match = await help.series(teacher, title="Junior Development", capacity=4, priceCents=9000, methods=["cash", "venmo"], startDate=world.in_days(3))
    sarah, _ = await help.player("Sarah Patel")
    made = await help.book(api, sarah, match, method="venmo")
    await help.soon(match)
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [match])
    roster = await api.get(f"/v1/coach/sessions/{match}/roster", headers=headers)
    assert roster.status_code == 200, roster.text[:200]
    assert roster.json()["items"][0]["markPaidMethods"] == ["venmo", "cash"]
    assert roster.json()["items"][0]["markPaidMethod"] == "venmo"
    assert roster.json()["items"][0]["paidFix"] is None
    marked = await api.post(f"/v1/coach/bookings/{made['booking']['id']}/mark-paid", headers=headers, json={"method": "cash"})
    assert marked.status_code == 200, marked.text[:200]
    await _db.db.query("UPDATE bookings SET paid_external_at = now() - interval '1 day' WHERE id = $1", [made["booking"]["id"]])
    await _db.db.query("UPDATE outside_receipts SET received_at = now() - interval '1 day' WHERE booking_id = $1", [made["booking"]["id"]])
    return {"teacher": teacher, "headers": headers, "sarah": sarah, "session": match, "booking": made["booking"]["id"]}


async def test_refund_sent_clears_coach_notice(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    match = await help.series(teacher, title="Saturday Match Play", capacity=4, priceCents=4000, methods=["cash"], startDate=world.in_days(3))
    maya, _ = await help.player("Maya Chen")
    made = await help.book(api, maya, match, method="cash")
    await help.soon(match)
    marked = await api.post(f"/v1/coach/bookings/{made['booking']['id']}/mark-paid", headers=headers, json={"method": "cash"})
    assert marked.status_code == 200, marked.text[:200]
    cancelled = await api.post(f"/v1/bookings/{made['booking']['id']}/cancel", headers=headers, json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:200]
    assert len(await _db.db.query("SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'payment.refund_directly'", [teacher["userId"]])) == 1
    [unread] = await _db.db.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL", [teacher["userId"]])
    sent = await api.post(f"/v1/coach/bookings/{made['booking']['id']}/refund-sent", headers=headers, json={})
    assert sent.status_code in (200, 201), sent.text[:200]
    assert await _db.db.query("SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'payment.refund_directly'", [teacher["userId"]]) == []
    [after] = await _db.db.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL", [teacher["userId"]])
    assert after["n"] == unread["n"] - 1


async def test_unmark_paid_reverses_receipt(api: httpx.AsyncClient) -> None:
    w = await _owed(api)
    marked = await api.post(f"/v1/coach/bookings/{w['booking']}/mark-paid", headers=w["headers"], json={"method": "cash"})
    assert marked.status_code == 200, marked.text[:200]
    assert marked.json()["message"] == "Marked paid"
    assert marked.json()["undoLabel"] == "Undo"
    assert marked.json()["paymentStatus"] == "paid_external"
    assert len(await _db.db.query("SELECT 1 FROM outside_receipts WHERE booking_id = $1", [w["booking"]])) == 1
    undone = await api.post(f"/v1/coach/bookings/{w['booking']}/undo-mark-paid", headers=w["headers"], json={})
    assert undone.status_code in (200, 201), undone.text[:200]
    assert undone.json()["message"] == "Back to not paid"
    assert undone.json()["paymentStatus"] == "due"
    assert undone.json()["payMethod"] == "venmo"
    [total] = await _db.db.query("SELECT COALESCE(sum(amount_cents), 0)::int AS n FROM outside_receipts WHERE booking_id = $1", [w["booking"]])
    assert total["n"] == 0
    summary = await api.get("/v1/coach/money/summary", headers=w["headers"])
    assert summary.status_code == 200, summary.text[:200]
    assert summary.json()["collectedCents"] == 0


async def test_unmark_paid_restores_claim_and_expires(api: httpx.AsyncClient) -> None:
    w = await _owed(api)
    sent = await api.post(f"/v1/bookings/{w['booking']}/mark-sent", headers=await on_the_phone(w["maya"]), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    marked = await api.post(f"/v1/coach/bookings/{w['booking']}/mark-paid", headers=w["headers"], json={})
    assert marked.status_code == 200, marked.text[:200]
    undone = await api.post(f"/v1/coach/bookings/{w['booking']}/undo-mark-paid", headers=w["headers"], json={})
    assert undone.status_code in (200, 201), undone.text[:200]
    roster = await api.get(f"/v1/coach/sessions/{w['session']}/roster", headers=w["headers"])
    assert roster.status_code == 200, roster.text[:200]
    claim = roster.json()["items"][0]["sentClaim"]
    assert (claim["method"], claim["amountCents"], claim["backCents"]) == ("venmo", 3500, 0)
    marked = await api.post(f"/v1/coach/bookings/{w['booking']}/mark-paid", headers=w["headers"], json={})
    assert marked.status_code == 200, marked.text[:200]
    await _db.db.query("UPDATE bookings SET paid_external_at = now() - interval '11 minutes' WHERE id = $1", [w["booking"]])
    late = await api.post(f"/v1/coach/bookings/{w['booking']}/undo-mark-paid", headers=w["headers"], json={})
    assert late.status_code == 409, late.text[:200]
    assert late.json()["error"]["details"]["reason"] == "undo_expired"
    await _db.db.query("UPDATE bookings SET paid_external_at = now() WHERE id = $1", [w["booking"]])
    cancelled = await api.post(f"/v1/bookings/{w['booking']}/cancel", headers=w["headers"], json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:200]
    blocked = await api.post(f"/v1/coach/bookings/{w['booking']}/undo-mark-paid", headers=w["headers"], json={})
    assert blocked.status_code == 409, blocked.text[:200]
    assert blocked.json()["error"]["details"]["reason"] == "undo_blocked"


async def test_mark_paid_offered_before_start_naming_lesson(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    seed = await help.series(teacher, title="Seed", capacity=40, priceCents=4000, methods=["cash"], audience="juniors", startDate=world.in_days(3))
    await help.book(api, dave, seed, playerIds=[leo["id"]], method="cash")
    _offering_id, first_id = await student_series(api, teacher, headers, leo["id"])
    accepted = await api.post(f"/v1/bookings/{first_id}/accept-invite", headers=await on_the_phone(dave), json={"allInSeries": False, "method": "cash"})
    assert accepted.status_code in (200, 201), accepted.text[:200]
    [session] = await _db.db.query("SELECT session_id AS id FROM bookings WHERE id = $1", [first_id])
    roster = await api.get(f"/v1/coach/sessions/{session['id']}/roster", headers=headers)
    assert roster.status_code == 200, roster.text[:200]
    [row] = [r for r in roster.json()["items"] if r["bookingId"] == first_id]
    assert row["actions"]["markPaid"] is True
    assert re.fullmatch(r"Mark Leo Kim’s \$90 for Private lesson on [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2} paid\? How did they pay\?", row["markPaidConfirm"])


async def test_undo_camp_mark_paid(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    c = await camp_with_two_groups(api, teacher, headers)
    _person, reg_id = await c["join"]("Ann Ray", c["whole"])
    marked = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=headers, json={"method": "cash"})
    assert marked.status_code == 200, marked.text[:200]
    undone = await api.post(f"/v1/host/registrations/{reg_id}/undo-mark-paid", headers=headers, json={})
    assert undone.status_code in (200, 201), undone.text[:200]
    assert undone.json()["message"] == "Back to not paid"
    [reg] = await _db.db.query("SELECT payment_status, paid_external_cents FROM event_registrations WHERE id = $1", [reg_id])
    assert (reg["payment_status"], reg["paid_external_cents"]) == ("due", 0)
    [total] = await _db.db.query("SELECT COALESCE(sum(amount_cents), 0)::int AS n FROM outside_receipts WHERE registration_id = $1", [reg_id])
    assert total["n"] == 0


async def test_change_paid_reverses_and_money_agrees(api: httpx.AsyncClient) -> None:
    w = await _paid_lesson(api)
    late = await api.post(f"/v1/coach/bookings/{w['booking']}/undo-mark-paid", headers=w["headers"], json={})
    assert late.status_code == 409, late.text[:200]
    assert late.json()["error"]["details"]["reason"] == "undo_expired"
    roster = await api.get(f"/v1/coach/sessions/{w['session']}/roster", headers=w["headers"])
    assert roster.status_code == 200, roster.text[:200]
    fix = roster.json()["items"][0]["paidFix"]
    assert fix["target"] == {"bookingId": w["booking"]}
    assert fix["methods"] == ["venmo", "cash"]
    assert fix["current"] == "cash"
    assert fix["changeLabel"] == "Change how they paid"
    assert fix["notPaidLabel"] == "Mark not paid"
    assert re.fullmatch(
        r"Mark Sarah Patel’s Junior Development on .+ as not paid\? Sarah Patel isn’t told now; the usual payment reminders will go out\.",
        fix["notPaidConfirm"],
    )
    changed = await api.post(f"/v1/coach/bookings/{w['booking']}/change-paid", headers=w["headers"], json={"method": "venmo"})
    assert changed.status_code == 200, changed.text[:200]
    assert changed.json()["message"] == "Changed to Venmo."
    receipts = await _db.db.query(
        "SELECT amount_cents AS amount, method, reverses_id AS reverses FROM outside_receipts WHERE booking_id = $1 ORDER BY created_at, amount_cents",
        [w["booking"]],
    )
    assert [(r["amount"], r["method"], r["reverses"] is not None) for r in receipts] == [(9000, "cash", False), (-9000, "cash", True), (9000, "venmo", False)]
    month = await api.get(f"/v1/coach/money/months/{world.in_days(-1)[0:7]}", headers=w["headers"])
    assert month.status_code == 200, month.text[:200]
    assert month.json()["paidOutsideCents"] == 9000
    assert len([r for r in month.json()["rows"] if r["type"] == "paid_outside" and "Venmo" in r["detail"]]) == 1
    clients = await api.get("/v1/coach/clients", headers=w["headers"])
    assert clients.status_code == 200, clients.text[:200]
    student = await api.get(f"/v1/coach/clients/{clients.json()['items'][0]['playerId']}", headers=w["headers"])
    assert student.status_code == 200, student.text[:200]
    assert student.json()["paid"]["rows"][0]["text"] == "Paid · Venmo · $90"
    assert student.json()["paid"]["rows"][0]["fix"]["current"] == "venmo"
    refused = await api.post(f"/v1/coach/bookings/{w['booking']}/change-paid", headers=w["headers"], json={"method": "zelle"})
    assert refused.status_code == 400, refused.text[:200]
    assert refused.json()["error"]["details"]["reason"] == "method_not_accepted"


async def test_mark_not_paid_next_day_owed_everywhere(api: httpx.AsyncClient) -> None:
    w = await _paid_lesson(api)
    undone = await api.post(f"/v1/coach/bookings/{w['booking']}/mark-not-paid", headers=w["headers"], json={})
    assert undone.status_code in (200, 201), undone.text[:200]
    assert undone.json()["message"] == "Back to not paid."
    [total] = await _db.db.query("SELECT COALESCE(sum(amount_cents), 0)::int AS n FROM outside_receipts WHERE booking_id = $1", [w["booking"]])
    assert total["n"] == 0
    month = await api.get(f"/v1/coach/money/months/{world.in_days(-1)[0:7]}", headers=w["headers"])
    assert month.status_code == 200, month.text[:200]
    assert month.json()["paidOutsideCents"] == 0
    summary = await api.get("/v1/coach/money/summary", headers=w["headers"])
    assert summary.status_code == 200, summary.text[:200]
    assert [o["bookingId"] for o in summary.json()["owed"]] == [w["booking"]]
    clients = await api.get("/v1/coach/clients", headers=w["headers"])
    assert clients.status_code == 200, clients.text[:200]
    assert clients.json()["items"][0]["owedCents"] == 9000
    again = await api.post(f"/v1/coach/bookings/{w['booking']}/mark-not-paid", headers=w["headers"], json={})
    assert again.status_code == 409, again.text[:200]
    assert again.json()["error"]["details"]["reason"] == "not_paid_outside"


async def test_no_money_back_leaves_fixes_refused_as_not_paid(api: httpx.AsyncClient) -> None:
    w = await _paid_lesson(api)
    await api.patch("/v1/coach/settings", headers=w["headers"], json={"noShowFeePct": 50})
    marked = await api.put(f"/v1/coach/bookings/{w['booking']}/attendance", headers=w["headers"], json={"outcome": "no_show"})
    assert marked.status_code in (200, 201), marked.text[:200]
    undone = await api.post(f"/v1/coach/bookings/{w['booking']}/mark-not-paid", headers=w["headers"], json={})
    assert undone.status_code in (200, 201), undone.text[:200]
    assert undone.json()["paymentStatus"] == "due"
    sent = await api.post(f"/v1/coach/bookings/{w['booking']}/refund-sent", headers=w["headers"], json={})
    assert sent.status_code in (200, 201), sent.text[:200]
    assert sent.json().get("sent") is False
    changed = await api.post(f"/v1/coach/bookings/{w['booking']}/change-paid", headers=w["headers"], json={"method": "venmo"})
    assert changed.status_code == 409, changed.text[:200]
    assert changed.json()["error"]["details"]["reason"] == "not_paid_outside"
    again = await api.post(f"/v1/coach/bookings/{w['booking']}/mark-not-paid", headers=w["headers"], json={})
    assert again.status_code == 409, again.text[:200]
    assert again.json()["error"]["details"]["reason"] == "not_paid_outside"


async def test_correcting_answered_no_show_refused(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    await help.pay_methods(api, headers)
    await api.patch("/v1/coach/settings", headers=headers, json={"noShowFeePct": 0})
    solo = await help.series(teacher, title="Clinic", capacity=4, priceCents=3500, methods=["venmo"], startDate=world.in_days(3))
    maya, _ = await help.player("Maya Chen")
    made = await help.book(api, maya, solo, method="venmo")
    await help.soon(solo)
    sent = await api.post(f"/v1/bookings/{made['booking']['id']}/mark-sent", headers=await on_the_phone(maya), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    await help.started(solo)
    marked = await api.put(f"/v1/coach/bookings/{made['booking']['id']}/attendance", headers=headers, json={"outcome": "no_show"})
    assert marked.status_code in (200, 201), marked.text[:200]
    [check] = await _db.db.query("SELECT id FROM claim_checks WHERE booking_id = $1", [made["booking"]["id"]])
    answered = await api.post(f"/v1/coach/money/checks/{check['id']}/answer", headers=headers, json={"got": True})
    assert answered.status_code in (200, 201), answered.text[:200]
    assert len(await _db.db.query("SELECT 1 FROM refunds_due WHERE booking_id = $1 AND sent_at IS NULL", [made["booking"]["id"]])) == 1
    fixed = await api.put(f"/v1/coach/bookings/{made['booking']['id']}/attendance", headers=headers, json={"outcome": "attended"})
    assert fixed.status_code == 409, fixed.text[:200]
    assert fixed.json()["error"]["details"]["reason"] == "money_returned"
    assert len(await _db.db.query("SELECT 1 FROM refunds_due WHERE booking_id = $1 AND sent_at IS NULL", [made["booking"]["id"]])) == 1
    roster = await api.get(f"/v1/coach/sessions/{solo}/roster", headers=headers)
    assert roster.status_code == 200, roster.text[:200]
    assert roster.json()["items"][0]["status"] == "no_show"
    assert len(await _db.db.query("SELECT 1 FROM outside_receipts WHERE booking_id = $1", [made["booking"]["id"]])) == 1
