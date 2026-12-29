import re

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def _card_teacher(api: httpx.AsyncClient, name: str = "Alex Rivera") -> tuple[dict, dict]:
    teacher = await world.coach(name)
    headers = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=headers, json={})
    assert connected.status_code == 200, connected.text[:200]
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text)
    assert provider
    done = await api.post("/api/dev/simulate", json={"action": "connect", "id": provider.group(1)})
    assert done.status_code == 200, done.text[:200]
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher, headers


async def _paid_series(api: httpx.AsyncClient, teacher: dict, **changes) -> str:
    base = {"priceCents": 4000, "methods": ["card"], "title": "Sunday Juniors Hit"}
    base.update(changes)
    lesson = await world.lesson(teacher, **base)
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    return session["id"]


async def _book_card(api: httpx.AsyncClient, session: str, name: str = "Maya Chen") -> tuple[dict, str]:
    person, _ = await help.player(name)
    booked = await api.post("/v1/bookings", headers=await on_the_phone(person), json={"sessionId": session})
    assert booked.status_code in (200, 201), booked.text[:300]
    await help.pay_checkout(api, booked.json()["checkoutUrl"])
    return person, booked.json()["booking"]["id"]


async def test_zero_fee_no_show_confirm_names_card_refund(api: httpx.AsyncClient) -> None:
    teacher, headers = await _card_teacher(api)
    session = await _paid_series(api, teacher)
    await api.patch("/v1/coach/settings", headers=headers, json={"noShowFeePct": 0})
    _, booking = await _book_card(api, session)
    await help.started(session)
    roster = await api.get(f"/v1/coach/sessions/{session}/roster", headers=headers)
    assert roster.status_code == 200, roster.text[:200]
    [row] = roster.json()["items"]
    found = re.search(r"so all \$([\d.]+) goes back to their card", row["noShowConfirm"])
    assert found
    amount = round(float(found.group(1)) * 100)
    assert amount > 4000
    marked = await api.put(f"/v1/coach/bookings/{booking}/attendance", headers=headers, json={"outcome": "no_show"})
    assert marked.status_code in (200, 201), marked.text[:200]
    [refunded] = await _db.db.query(
        "SELECT (refund_requested_cents + fee_refund_requested_cents)::int AS cents FROM payments "
        "WHERE booking_id = $1 AND status <> 'canceled' AND purpose = 'booking'",
        [booking],
    )
    assert refunded["cents"] == round(amount)
    assert amount > 4000


async def test_no_show_fee_owed_after_failed_card(api: httpx.AsyncClient) -> None:
    for pct, fee in ((0, None), (25, 2000), (100, 8000)):
        teacher, headers = await _card_teacher(api)
        session = await _paid_series(api, teacher, priceCents=8000, kind="private", capacity=1, card_timing="after_session")
        await api.patch("/v1/coach/settings", headers=headers, json={"noShowFeePct": pct})
        maya, booking = await _book_card(api, session)
        await _db.db.query("UPDATE bookings SET payment_status = 'failed' WHERE id = $1", [booking])
        await help.started(session)
        marked = await api.put(f"/v1/coach/bookings/{booking}/attendance", headers=headers, json={"outcome": "no_show"})
        assert marked.status_code in (200, 201), marked.text[:200]
        charges = await _db.db.query(
            "SELECT amount_cents AS amount FROM payments WHERE booking_id = $1 AND purpose = 'no_show_fee' AND status <> 'canceled'", [booking]
        )
        assert charges == []
        [status] = await _db.db.query("SELECT payment_status AS s, balance_due_cents AS owed FROM bookings WHERE id = $1", [booking])
        assert (status["s"], status["owed"]) == (("waived", None) if fee is None else ("due", fee))
        [notice] = await _db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'booking.no_show'", [maya["userId"]])
        assert re.search(r"No-show fee: \$[\d.]+. Pay Alex\." if fee else r"No fee this time\.", notice["body"])


async def test_undo_refused_once_card_settled_or_changed(api: httpx.AsyncClient) -> None:
    teacher, headers = await _card_teacher(api)
    session = await _paid_series(api, teacher, priceCents=9000, kind="private", capacity=1, card_timing="after_session")
    _, booking = await _book_card(api, session)
    await _db.db.query("UPDATE payment_methods SET id = id || '_declined' WHERE user_id = (SELECT booked_by_user_id FROM bookings WHERE id = $1)", [booking])
    await help.started(session)
    marked = await api.put(f"/v1/coach/bookings/{booking}/attendance", headers=headers, json={"outcome": "attended"})
    assert marked.status_code in (200, 201), marked.text[:200]
    [status] = await _db.db.query("SELECT payment_status AS s FROM bookings WHERE id = $1", [booking])
    assert status["s"] == "failed"
    paid = await api.post(f"/v1/coach/bookings/{booking}/mark-paid", headers=headers, json={"method": "cash"})
    assert paid.status_code == 200, paid.text[:200]
    [charge] = await _db.db.query("SELECT id, status FROM payments WHERE booking_id = $1 AND purpose = 'booking'", [booking])
    assert charge["status"] == "canceled"
    await _db.db.query("UPDATE payments SET status = 'succeeded' WHERE id = $1", [charge["id"]])
    blocked = await api.post(f"/v1/coach/bookings/{booking}/undo-mark-paid", headers=headers, json={})
    assert blocked.status_code == 409, blocked.text[:200]
    assert blocked.json()["error"]["details"]["reason"] == "undo_blocked"
    await _db.db.query("UPDATE payments SET status = 'canceled' WHERE id = $1", [charge["id"]])
    await _db.db.query("UPDATE payments SET updated_at = now() + interval '1 second' WHERE booking_id = $1 AND purpose = 'card_setup'", [booking])
    changed = await api.post(f"/v1/coach/bookings/{booking}/undo-mark-paid", headers=headers, json={})
    assert changed.status_code == 409, changed.text[:200]
    assert changed.json()["error"]["details"]["reason"] == "undo_blocked"


async def test_cash_mark_paid_on_declined_card_after_restores_card(api: httpx.AsyncClient) -> None:
    teacher, headers = await _card_teacher(api)
    session = await _paid_series(api, teacher, priceCents=9000, kind="private", capacity=1, card_timing="after_session")
    _, booking = await _book_card(api, session)
    await _db.db.query("UPDATE payment_methods SET id = id || '_declined' WHERE user_id = (SELECT booked_by_user_id FROM bookings WHERE id = $1)", [booking])
    await help.started(session)
    marked = await api.put(f"/v1/coach/bookings/{booking}/attendance", headers=headers, json={"outcome": "attended"})
    assert marked.status_code in (200, 201), marked.text[:200]
    paid = await api.post(f"/v1/coach/bookings/{booking}/mark-paid", headers=headers, json={"method": "cash"})
    assert paid.status_code == 200, paid.text[:200]
    assert (paid.json()["paymentStatus"], paid.json()["payMethod"]) == ("paid_external", "cash")
    undone = await api.post(f"/v1/coach/bookings/{booking}/undo-mark-paid", headers=headers, json={})
    assert undone.status_code in (200, 201), undone.text[:200]
    assert (undone.json()["paymentStatus"], undone.json()["payMethod"], undone.json()["cardTiming"]) == ("failed", "card", "after_session")
    [payment] = await _db.db.query("SELECT status FROM payments WHERE booking_id = $1 AND purpose = 'booking'", [booking])
    assert payment["status"] == "failed"


async def test_no_show_on_card_paid_says_fee_covered(api: httpx.AsyncClient) -> None:
    teacher, headers = await _card_teacher(api)
    session = await _paid_series(api, teacher)
    await api.patch("/v1/coach/settings", headers=headers, json={"noShowFeePct": 100})
    sarah, booking = await _book_card(api, session, "Sarah Patel")
    await help.started(session)
    marked = await api.put(f"/v1/coach/bookings/{booking}/attendance", headers=headers, json={"outcome": "no_show"})
    assert marked.status_code in (200, 201), marked.text[:200]
    [note] = await _db.db.query("SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'booking.no_show'", [sarah["userId"]])
    assert note["title"] == "Sarah missed Sunday Juniors Hit"
    assert note["body"].endswith(". No-show fee: $40, covered by what you paid. Nothing more to pay.")


async def test_cancel_confirm_states_real_card_refund(api: httpx.AsyncClient) -> None:
    teacher, headers = await _card_teacher(api)
    session = await _paid_series(api, teacher, title="Private", kind="private", capacity=1)
    _, booking = await _book_card(api, session, "Sarah Patel")
    detail = await api.get(f"/v1/coach/sessions/{session}", headers=headers)
    assert detail.status_code == 200, detail.text[:200]
    found = re.search(r"Sarah Patel gets \$([\d.]+) back on their card\.", detail.json()["cancelConfirm"])
    assert found
    amount = round(float(found.group(1)) * 100)
    assert amount > 4000
    cancelled = await api.post(f"/v1/coach/sessions/{session}/cancel", headers=headers, json={"reasonKey": "weather"})
    assert cancelled.status_code in (200, 201), cancelled.text[:200]
    [refunded] = await _db.db.query(
        "SELECT (refund_requested_cents + fee_refund_requested_cents)::int AS cents FROM payments "
        "WHERE booking_id = $1 AND status <> 'canceled' AND purpose = 'booking'",
        [booking],
    )
    assert refunded["cents"] == round(amount)


async def test_removed_card_paid_kid_reads_removed(api: httpx.AsyncClient) -> None:
    teacher, headers = await _card_teacher(api)
    session = await _paid_series(api, teacher)
    _, booking = await _book_card(api, session)
    cancelled = await api.post(f"/v1/bookings/{booking}/cancel", headers=headers, json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:200]
    clients = await api.get("/v1/coach/clients", headers=headers)
    assert clients.status_code == 200, clients.text[:200]
    page = await api.get(f"/v1/coach/clients/{clients.json()['items'][0]['playerId']}", headers=headers)
    assert page.status_code == 200, page.text[:200]
    assert re.fullmatch(r"Paid · Card · \$[0-9.]+ \(\+ \$[0-9.]+ card fee\) · Removed · Refunded \$[0-9.]+", page.json()["paid"]["rows"][0]["text"])
