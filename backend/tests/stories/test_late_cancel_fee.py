import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _teacher(api: httpx.AsyncClient) -> tuple[dict, dict[str, str]]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test', cancel_window_hours = 24, late_cancel_fee_pct = 50 WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher, await on_the_phone(teacher)


async def _lesson(teacher: dict, methods: list[str], card_timing: str | None = None) -> str:
    extra: dict[str, object] = {"methods": methods}
    if card_timing is not None:
        extra["cardTiming"] = card_timing
    lesson = await world.lesson(
        teacher,
        kind="group",
        capacity=8,
        priceCents=9000,
        audience="adults",
        startDate=world.in_days(3),
        startTime="10:00",
        durationMinutes=60,
        **extra,
    )
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    return row["id"]


async def _saved_card(user_id: str, tag: str) -> None:
    await db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES ($1, $2, 'dev', 'visa', '4242', true)",
        [f"pm_lcf_{tag}", user_id],
    )


async def _player_id(user_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [user_id])
    return row["id"]


async def _bill(booking_id: str) -> tuple[str, str, int | None]:
    [row] = await db.db.query("SELECT status, payment_status AS pay, balance_due_cents AS due FROM bookings WHERE id = $1", [booking_id])
    return row["status"], row["pay"], row["due"]


async def test_day_before_fee_stands_as_bill_and_pays_by_link(api: httpx.AsyncClient, database: db.Db) -> None:
    import re

    teacher, _coach = await _teacher(api)
    session_id = await _lesson(teacher, ["card"], "day_before")
    dave = await world.player("Dave Parent")
    await _saved_card(dave["userId"], "t1")
    made = await world.booked(dave, session_id, method="card")
    assert (made["booking"]["status"], made["booking"]["paymentStatus"]) == ("confirmed", "due")
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '12 hours' WHERE id = $1", [session_id])
    cancelled = await api.post(f"/v1/bookings/{made['booking']['id']}/cancel", headers=keyed(await on_the_phone(dave)), json={})
    assert cancelled.is_success, cancelled.text[:300]
    assert await _bill(made["booking"]["id"]) == ("late_cancelled", "due", 4500)
    charges = await db.db.query(
        "SELECT count(*)::int AS n FROM payments WHERE booking_id = $1 AND purpose = 'late_cancel_fee' AND status = 'succeeded'",
        [made["booking"]["id"]],
    )
    assert charges[0]["n"] == 0
    headers = await on_the_phone(dave)
    link = await api.post(f"/v1/bookings/{made['booking']['id']}/pay-balance", headers=keyed(headers))
    assert link.is_success, link.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", link.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]
    assert await _bill(made["booking"]["id"]) == ("late_cancelled", "paid", None)
    detail = await api.get(f"/v1/bookings/{made['booking']['id']}", headers=headers)
    assert detail.is_success, detail.text[:300]
    assert detail.json()["balanceDueCents"] == 0


async def test_unpaid_fee_bill_settles_cash_once(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, coach = await _teacher(api)
    session_id = await _lesson(teacher, ["card", "cash"], "day_before")
    dave = await world.player("Dave Parent")
    await _saved_card(dave["userId"], "t2")
    made = await world.booked(dave, session_id, method="card")
    await db.db.query("DELETE FROM payment_methods WHERE user_id = $1", [dave["userId"]])
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '12 hours' WHERE id = $1", [session_id])
    cancelled = await api.post(f"/v1/bookings/{made['booking']['id']}/cancel", headers=keyed(await on_the_phone(dave)), json={})
    assert cancelled.is_success, cancelled.text[:300]
    assert await _bill(made["booking"]["id"]) == ("late_cancelled", "due", 4500)
    detail = await api.get(f"/v1/bookings/{made['booking']['id']}", headers=await on_the_phone(dave))
    assert detail.is_success, detail.text[:300]
    assert detail.json()["balanceDueCents"] == 4500
    paid = await api.post(f"/v1/coach/bookings/{made['booking']['id']}/mark-paid", headers=keyed(coach), json={"method": "cash"})
    assert paid.is_success, paid.text[:300]
    assert await _bill(made["booking"]["id"]) == ("late_cancelled", "paid_external", None)
    [receipt] = await db.db.query("SELECT amount_cents AS cents FROM outside_receipts WHERE booking_id = $1", [made["booking"]["id"]])
    assert receipt["cents"] == 4500
    again = await api.post(f"/v1/coach/bookings/{made['booking']['id']}/mark-paid", headers=keyed(coach), json={"method": "cash"})
    assert again.status_code == 409, again.text[:300]


async def test_coach_waives_open_fee_bill(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, coach = await _teacher(api)
    session_id = await _lesson(teacher, ["card"], "day_before")
    dave = await world.player("Dave Parent")
    await _saved_card(dave["userId"], "t3")
    made = await world.booked(dave, session_id, method="card")
    await db.db.query("DELETE FROM payment_methods WHERE user_id = $1", [dave["userId"]])
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '12 hours' WHERE id = $1", [session_id])
    cancelled = await api.post(f"/v1/bookings/{made['booking']['id']}/cancel", headers=keyed(await on_the_phone(dave)), json={})
    assert cancelled.is_success, cancelled.text[:300]
    assert await _bill(made["booking"]["id"]) == ("late_cancelled", "due", 4500)
    waived = await api.post(f"/v1/coach/bookings/{made['booking']['id']}/waive-fee", headers=keyed(coach))
    assert waived.is_success, waived.text[:300]
    assert await _bill(made["booking"]["id"]) == ("late_cancelled", "waived", None)


async def test_paid_card_cancel_keeps_only_fee(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _coach = await _teacher(api)
    session_id = await _lesson(teacher, ["card"])
    dave = await world.player("Dave Parent")
    headers = await on_the_phone(dave)
    made = await api.post(
        "/v1/bookings", headers=keyed(headers), json={"sessionId": session_id, "playerIds": [await _player_id(dave["userId"])], "method": "card"}
    )
    assert made.status_code == 201, made.text[:300]
    assert made.json()["booking"]["status"] == "held"
    import re

    payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]
    assert await _bill(made.json()["booking"]["id"]) == ("confirmed", "paid", None)
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '12 hours' WHERE id = $1", [session_id])
    cancelled = await api.post(f"/v1/bookings/{made.json()['booking']['id']}/cancel", headers=keyed(headers), json={})
    assert cancelled.is_success, cancelled.text[:300]
    assert await _bill(made.json()["booking"]["id"]) == ("late_cancelled", "paid", None)
    [back] = await db.db.query("SELECT refund_requested_cents AS req, amount_cents AS amount FROM payments WHERE id = $1", [payment])
    assert (back["req"], back["amount"]) == (4500, 9000)


async def _open_fee_bill(api: httpx.AsyncClient, tag: str) -> tuple[str, dict[str, str]]:
    teacher, _coach = await _teacher(api)
    session_id = await _lesson(teacher, ["card"], "day_before")
    dave = await world.player("Dave Parent")
    await _saved_card(dave["userId"], tag)
    made = await world.booked(dave, session_id, method="card")
    assert made["booking"]["status"] == "confirmed"
    await db.db.query("DELETE FROM payment_methods WHERE user_id = $1", [dave["userId"]])
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '12 hours' WHERE id = $1", [session_id])
    headers = await on_the_phone(dave)
    cancelled = await api.post(f"/v1/bookings/{made['booking']['id']}/cancel", headers=keyed(headers), json={})
    assert cancelled.is_success, cancelled.text[:300]
    assert await _bill(made["booking"]["id"]) == ("late_cancelled", "due", 4500)
    return made["booking"]["id"], headers


async def test_fee_bill_pays_by_card_link_once(api: httpx.AsyncClient, database: db.Db) -> None:
    import re

    booking_id, headers = await _open_fee_bill(api, "t5")
    link = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers=keyed(headers))
    assert link.is_success, link.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", link.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]
    assert await _bill(booking_id) == ("late_cancelled", "paid", None)
    [row] = await db.db.query("SELECT purpose, amount_cents AS amount, status FROM payments WHERE id = $1", [payment])
    assert (row["purpose"], row["amount"], row["status"]) == ("late_cancel_fee", 4500, "succeeded")
    detail = await api.get(f"/v1/bookings/{booking_id}", headers=headers)
    assert detail.json()["balanceDueCents"] == 0


async def test_fee_bill_never_pays_twice(api: httpx.AsyncClient, database: db.Db) -> None:
    import re

    booking_id, headers = await _open_fee_bill(api, "t6")
    link = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers=keyed(headers))
    assert link.is_success, link.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", link.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]
    second = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers=keyed(headers))
    assert second.status_code == 409, second.text[:300]
    replay = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert replay.is_success, replay.text[:300]
    net = await db.db.query(
        "SELECT COALESCE(sum(amount_cents - refund_requested_cents), 0)::int AS net FROM payments "
        "WHERE booking_id = $1 AND purpose = 'late_cancel_fee' AND status IN ('succeeded','partially_refunded','refunded')",
        [booking_id],
    )
    assert net[0]["net"] == 4500


async def test_no_show_fee_bill_pays_by_card_link(api: httpx.AsyncClient, database: db.Db) -> None:
    import re

    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test', no_show_fee_pct = 50 WHERE id = $1",
        [teacher["providerId"]],
    )
    coach = await on_the_phone(teacher)
    lesson = await world.lesson(
        teacher,
        kind="group",
        capacity=8,
        priceCents=9000,
        methods=["card"],
        cardTiming="after_session",
        audience="adults",
        startDate=world.in_days(3),
        startTime="10:00",
        durationMinutes=60,
    )
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    dave = await world.player("Dave Parent")
    await _saved_card(dave["userId"], "t7")
    made = await world.booked(dave, session["id"], method="card")
    assert made["booking"]["status"] == "confirmed"
    await db.db.query("DELETE FROM payment_methods WHERE user_id = $1", [dave["userId"]])
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    marked = await api.put(f"/v1/coach/bookings/{made['booking']['id']}/attendance", headers=coach, json={"outcome": "no_show"})
    assert marked.is_success, marked.text[:300]
    assert await _bill(made["booking"]["id"]) == ("no_show", "due", 4500)
    headers = await on_the_phone(dave)
    link = await api.post(f"/v1/bookings/{made['booking']['id']}/pay-balance", headers=keyed(headers))
    assert link.is_success, link.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", link.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]
    assert await _bill(made["booking"]["id"]) == ("no_show", "paid", None)


async def _late_cancel_unpaid(api: httpx.AsyncClient, method: str, fee_pct: int = 50, tag: str = "x") -> tuple[str, dict, dict]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET charges_enabled = true, stripe_account_id = $3, cancel_window_hours = 24, late_cancel_fee_pct = $2,"
        " venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"], fee_pct, f"acct_unpaid_{tag}_{method}"],
    )
    lesson = await world.lesson(
        teacher,
        kind="group",
        capacity=8,
        priceCents=9000,
        audience="adults",
        startDate=world.in_days(3),
        startTime="10:00",
        durationMinutes=60,
        methods=[method] if method != "card" else ["card"],
        **({"cardTiming": "day_before"} if method == "card" else {}),
    )
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    dave = await world.player("Dave Parent")
    headers = await on_the_phone(dave)
    if method == "card":
        await _saved_card(dave["userId"], f"unpaid_{tag}")
        made = await world.booked(dave, row["id"], method="card")
        bid = made["booking"]["id"]
    else:
        made = await api.post(
            "/v1/bookings", headers=keyed(headers), json={"sessionId": row["id"], "playerIds": [await _player_id(dave["userId"])], "method": method}
        )
        assert made.status_code == 201, made.text[:300]
        bid = made.json()["booking"]["id"]
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '12 hours' WHERE id = $1", [row["id"]])
    return bid, headers, teacher


async def test_unpaid_late_cancel_owes_fee_cash_venmo_zelle(api: httpx.AsyncClient, database: db.Db) -> None:
    for n, method in enumerate(("cash", "venmo", "zelle")):
        bid, headers, _ = await _late_cancel_unpaid(api, method, 50, f"m{n}")
        detail = await api.get(f"/v1/bookings/{bid}", headers=headers)
        assert detail.json()["cancelTerms"]["summary"] == "You still owe $45.", (method, detail.text[:300])
        cancelled = await api.post(f"/v1/bookings/{bid}/cancel", headers=keyed(headers), json={})
        assert cancelled.is_success, cancelled.text[:300]
        assert cancelled.json()["message"] == "You still owe $45.", (method, cancelled.text[:300])
        assert await _bill(bid) == ("late_cancelled", "due", 4500), method


async def test_unpaid_late_cancel_full_fee_and_card_bill(api: httpx.AsyncClient, database: db.Db) -> None:
    bid, headers, _ = await _late_cancel_unpaid(api, "cash", 100, "full")
    cancelled = await api.post(f"/v1/bookings/{bid}/cancel", headers=keyed(headers), json={})
    assert cancelled.is_success, cancelled.text[:300]
    assert await _bill(bid) == ("late_cancelled", "due", 9000)
    assert cancelled.json()["message"] == "You still owe $90."
    bid, headers, _ = await _late_cancel_unpaid(api, "card", 50, "card")
    cancelled = await api.post(f"/v1/bookings/{bid}/cancel", headers=keyed(headers), json={})
    assert cancelled.is_success, cancelled.text[:300]
    assert await _bill(bid) == ("late_cancelled", "due", 4500)
    [charge] = await db.db.query(
        "SELECT count(*)::int AS n FROM payments WHERE booking_id = $1 AND purpose = 'late_cancel_fee' AND status = 'succeeded'", [bid]
    )
    assert charge["n"] == 0


async def test_two_children_each_owe_their_own_fee(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test_kids',"
        " cancel_window_hours = 24, late_cancel_fee_pct = 50, venmo_handle = 'coachvenmo' WHERE id = $1",
        [teacher["providerId"]],
    )
    lesson = await world.lesson(
        teacher, kind="group", capacity=8, priceCents=9000, audience="all", startDate=world.in_days(3), startTime="10:00", durationMinutes=60, methods=["cash"]
    )
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    dave = await world.player("Dave Parent")
    noah = await world.junior(dave, "Noah Kim", 2015)
    leo = await world.junior(dave, "Leo Kim", 2016)
    headers = await on_the_phone(dave)
    made = await api.post("/v1/bookings", headers=keyed(headers), json={"sessionId": row["id"], "playerIds": [noah["id"], leo["id"]], "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '12 hours' WHERE id = $1", [row["id"]])
    bids = [b["id"] for b in made.json()["bookings"]] if "bookings" in made.json() else [made.json()["booking"]["id"]]
    for bid in bids:
        cancelled = await api.post(f"/v1/bookings/{bid}/cancel", headers=keyed(headers), json={})
        assert cancelled.is_success, cancelled.text[:300]
        assert await _bill(bid) == ("late_cancelled", "due", 4500)


async def test_late_cancel_twice_bills_once(api: httpx.AsyncClient, database: db.Db) -> None:
    bid, headers, _ = await _late_cancel_unpaid(api, "cash")
    first = await api.post(f"/v1/bookings/{bid}/cancel", headers=keyed(headers), json={})
    assert first.is_success, first.text[:300]
    second = await api.post(f"/v1/bookings/{bid}/cancel", headers=keyed(headers), json={})
    assert second.status_code != 200, second.text[:300]
    assert await _bill(bid) == ("late_cancelled", "due", 4500)


async def test_fee_same_sum_everywhere(api: httpx.AsyncClient, database: db.Db) -> None:
    import re

    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_sums1', cancel_window_hours = 24, late_cancel_fee_pct = 50 WHERE id = $1",
        [teacher["providerId"]],
    )
    coach = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    lesson = await world.lesson(
        teacher,
        kind="group",
        capacity=8,
        priceCents=9000,
        audience="adults",
        startDate=world.in_days(3),
        startTime="10:00",
        durationMinutes=60,
        methods=["cash", "card"],
    )
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    dave = await world.player("Dave Parent")
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [dave["userId"]])
    headers = await on_the_phone(dave)
    made = await api.post("/v1/bookings", headers=keyed(headers), json={"sessionId": row["id"], "playerIds": [player["id"]], "method": "cash"})
    bid = made.json()["booking"]["id"]
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '12 hours' WHERE id = $1", [row["id"]])
    detail = await api.get(f"/v1/bookings/{bid}", headers=headers)
    assert detail.json()["cancelTerms"]["summary"] == "You still owe $45."
    cancelled = await api.post(f"/v1/bookings/{bid}/cancel", headers=keyed(headers), json={})
    assert cancelled.json()["message"] == "You still owe $45."
    ledger = await api.get("/v1/money/ledger", headers=headers)
    [fee_row] = [r for r in ledger.json()["pending"] if r.get("ref") == bid]
    assert (fee_row["amountCents"], fee_row["label"]) == (-4500, "Late fee")
    todo = await api.get("/v1/todo", headers=headers)
    [pay_card] = [c for c in todo.json()["cards"] if c["kind"] == "pay"]
    assert "$45 late cancel fee" in pay_card["text"]
    summary = await api.get("/v1/coach/money/summary", headers=coach)
    assert summary.json()["owedCents"] == 4500
    page = await api.get(f"/v1/bookings/{bid}", headers=headers)
    assert page.json()["balanceDueCents"] == 4500
    link = await api.post(f"/v1/bookings/{bid}/pay-balance", headers=keyed(headers))
    assert link.is_success, link.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", link.json()["checkoutUrl"]).group(1)
    [amount] = await db.db.query("SELECT amount_cents AS cents FROM payments WHERE id = $1", [payment])
    assert amount["cents"] == 4500
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [row["id"]])
    reminded = await api.post("/v1/coach/money/reminders", headers=keyed(coach), json={"bookingId": bid})
    assert reminded.is_success, reminded.text[:300]
    [note] = await db.db.query("SELECT body FROM notifications WHERE kind = 'payment.reminder' ORDER BY created_at DESC LIMIT 1")
    assert "$45" in note["body"], note["body"]
