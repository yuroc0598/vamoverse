import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, on_the_website


async def _kept(api: httpx.AsyncClient, teacher: dict) -> dict[str, int]:
    summary = await api.get("/v1/coach/money/summary", headers=await on_the_phone(teacher))
    assert summary.status_code == 200, summary.text[:200]
    body = summary.json()
    return {"collected": body["collectedCents"], "givenBack": body["refundedCents"], "kept": body["collectedCents"] - body["refundedCents"]}


async def _teacher(api, fee_pct: int = 25) -> dict:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    tuned = await api.patch("/v1/coach/settings", headers=coach, json={"noShowFeePct": fee_pct})
    assert tuned.status_code == 200, tuned.text[:200]
    handle = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis"})
    assert handle.status_code == 200, handle.text[:200]
    return teacher


async def _lesson(teacher: dict, price_cents: int = 10000, method: str = "cash") -> tuple[dict, str, dict]:
    group = await world.lesson(teacher, priceCents=price_cents, methods=["cash", "venmo"])
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    person = await world.player()
    booking = await world.booked(person, session["id"], method=method)
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    return teacher, booking["booking"]["id"], person


async def _answer_open_checks(api: httpx.AsyncClient, teacher: dict, booking_id: str) -> int:
    checks = await _db.db.query("SELECT id FROM claim_checks WHERE booking_id = $1 AND answered_at IS NULL", [booking_id])
    for check in checks:
        answered = await api.post(f"/v1/coach/money/checks/{check['id']}/answer", headers=await on_the_phone(teacher), json={"got": True})
        assert answered.status_code == 200, answered.text[:200]
    return len(checks)


async def test_no_show_keeps_the_fee_out_of_cash(api: httpx.AsyncClient) -> None:
    teacher, bid, _ = await _lesson(await _teacher(api))
    coach = await on_the_phone(teacher)
    assert (await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=coach, json={"method": "cash"})).status_code == 200
    assert (await api.put(f"/v1/coach/bookings/{bid}/attendance", headers=coach, json={"outcome": "no_show"})).status_code == 200
    await _answer_open_checks(api, teacher, bid)
    assert (await api.post(f"/v1/coach/bookings/{bid}/refund-sent", headers=coach, json={})).status_code == 200
    assert await _kept(api, teacher) == {"collected": 10000, "givenBack": 7500, "kept": 2500}


async def test_no_show_waived_gives_everything_back(api: httpx.AsyncClient) -> None:
    teacher, bid, _ = await _lesson(await _teacher(api))
    coach = await on_the_phone(teacher)
    assert (await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=coach, json={"method": "cash"})).status_code == 200
    assert (await api.put(f"/v1/coach/bookings/{bid}/attendance", headers=coach, json={"outcome": "no_show", "waiveFee": True})).status_code == 200
    assert (await api.post(f"/v1/coach/bookings/{bid}/refund-sent", headers=coach, json={})).status_code == 200
    assert await _kept(api, teacher) == {"collected": 10000, "givenBack": 10000, "kept": 0}


async def test_no_show_keeps_the_fee_out_of_venmo(api: httpx.AsyncClient) -> None:
    teacher, bid, person = await _lesson(await _teacher(api), method="venmo")
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=await on_the_phone(person), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    coach = await on_the_phone(teacher)
    assert (await api.put(f"/v1/coach/bookings/{bid}/attendance", headers=coach, json={"outcome": "no_show"})).status_code == 200
    await _answer_open_checks(api, teacher, bid)
    assert (await api.post(f"/v1/coach/bookings/{bid}/refund-sent", headers=coach, json={})).status_code == 200
    assert await _kept(api, teacher) == {"collected": 10000, "givenBack": 7500, "kept": 2500}


async def _camp(teacher: dict, method: str = "cash") -> tuple[dict, dict]:
    camp = await world.camp(
        teacher,
        methods=["cash", "venmo"],
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        options=[{"label": "All three days", "priceCents": 30000}],
    )
    person = await world.player("Leo Kim")
    signed = await world.registered(person, camp, method=method)
    return camp, signed["registration"], person


async def test_cancelled_camp_day_keeps_two_thirds_and_leaves_the_receipt(api: httpx.AsyncClient, database: _db.Db) -> None:
    teacher = await _teacher(api)
    camp, registration, _ = await _camp(teacher)
    coach = await on_the_phone(teacher)
    assert (await api.post(f"/v1/host/registrations/{registration['id']}/mark-paid", headers=coach, json={"method": "cash"})).status_code == 200
    [receipt] = await database.query("SELECT amount_cents AS amount FROM outside_receipts")
    [day] = await database.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date DESC LIMIT 1", [camp["event"]["id"]])
    assert (await api.post(f"/v1/host/events/{camp['event']['id']}/days/{day['id']}/cancel", headers=coach, json={"reason": "Rain"})).status_code == 200
    assert (await api.post(f"/v1/host/registrations/{registration['id']}/refund-sent", headers=coach, json={})).status_code == 200
    assert await _kept(api, teacher) == {"collected": 30000, "givenBack": 10000, "kept": 20000}
    [same] = await database.query("SELECT amount_cents AS amount FROM outside_receipts")
    assert same == receipt


async def test_cancelled_camp_before_paid_collects_only_after_the_answer(api: httpx.AsyncClient) -> None:
    teacher = await _teacher(api)
    camp, registration, leo = await _camp(teacher, method="venmo")
    coach = await on_the_phone(teacher)
    mine = await api.post(f"/v1/registrations/{registration['id']}/mark-sent", headers=await on_the_phone(leo), json={"method": "venmo"})
    assert mine.status_code == 200, mine.text[:200]
    assert (await api.post(f"/v1/host/events/{camp['event']['id']}/cancel", headers=coach, json={"reason": "Rain"})).status_code == 200
    assert (await _kept(api, teacher))["collected"] == 0
    [check] = await _db.db.query("SELECT id FROM claim_checks WHERE registration_id = $1 AND answered_at IS NULL", [registration["id"]])
    answered = await api.post(f"/v1/coach/money/checks/{check['id']}/answer", headers=coach, json={"got": True})
    assert answered.status_code == 200, answered.text[:200]
    assert (await api.post(f"/v1/host/registrations/{registration['id']}/refund-sent", headers=coach, json={})).status_code == 200
    assert await _kept(api, teacher) == {"collected": 30000, "givenBack": 30000, "kept": 0}


async def test_not_received_then_cash_paid_leaves_two_hundred(api: httpx.AsyncClient, database: _db.Db) -> None:
    teacher = await _teacher(api)
    camp, registration, leo = await _camp(teacher, method="venmo")
    coach = await on_the_phone(teacher)
    mine = await api.post(f"/v1/registrations/{registration['id']}/mark-sent", headers=await on_the_phone(leo), json={"method": "venmo"})
    assert mine.status_code == 200, mine.text[:200]
    [day] = await database.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1", [camp["event"]["id"]])
    assert (await api.post(f"/v1/host/events/{camp['event']['id']}/days/{day['id']}/cancel", headers=coach, json={"reason": "Rain"})).status_code == 200
    assert (await _kept(api, teacher))["collected"] == 0
    [check] = await database.query("SELECT id FROM claim_checks WHERE registration_id = $1 AND answered_at IS NULL", [registration["id"]])
    assert check["id"]
    assert await _kept(api, teacher) == {"collected": 0, "givenBack": 0, "kept": 0}
    [n] = await database.query("SELECT COALESCE(sum(amount_cents), 0)::int AS n FROM outside_receipts")
    assert n["n"] == 0
    denied = await api.post("/v1/coach/money/claim-answers", headers=coach, json={"registrationId": registration["id"], "got": False})
    assert denied.status_code == 200, denied.text[:200]
    assert (await api.post(f"/v1/host/registrations/{registration['id']}/mark-paid", headers=coach, json={"method": "cash"})).status_code == 200
    assert await _kept(api, teacher) == {"collected": 20000, "givenBack": 0, "kept": 20000}
    assert (await api.get("/v1/money/ledger", headers=await on_the_website(teacher))).status_code == 200
