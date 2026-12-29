import httpx

from app.core import db as _db
from app.core.db import tx
from app.domains.payments.service.core import record_refund
from app.domains.settlement.service.settlement import apply_processor_event
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import money, people


async def _paid_booking(api: httpx.AsyncClient) -> tuple[dict, dict, str, str]:
    teacher = await money.coach()
    await people.connect_card(api, teacher)
    parent = await world.player("Maya Chen")
    batch = await money.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["card"], audience="all", title="Clinic")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[await _self(parent)], method="card")
    bid = made["booking"]["id"]
    payment = await people.pay_checkout(api, made["checkoutUrl"])
    return teacher, parent, bid, payment


async def _self(person: dict) -> str:
    mine = {"id": await people.player_id(person["userId"])}
    return mine["id"]


async def _month(api: httpx.AsyncClient, teacher: dict, month: str) -> dict:
    seen = await api.get(f"/v1/coach/money/months/{month}", headers=await on_the_phone(teacher))
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def test_month_uses_paid_at_not_created_at(api: httpx.AsyncClient) -> None:
    teacher, _, _, payment = await _paid_booking(api)
    await _db.db.query("UPDATE payments SET created_at = '2026-10-31T23:50:00-07:00', paid_at = '2026-11-01T00:10:00-07:00' WHERE id = $1", [payment])
    assert (await _month(api, teacher, "2026-10"))["collectedCents"] == 0
    assert (await _month(api, teacher, "2026-11"))["collectedCents"] == 4000


async def test_month_counts_refund_when_it_happened(api: httpx.AsyncClient) -> None:
    teacher, _, _, payment = await _paid_booking(api)
    await _db.db.query("UPDATE payments SET paid_at = '2026-10-15T18:00:00.000Z' WHERE id = $1", [payment])
    async with tx() as t:
        await record_refund(t, payment, 1000, 0, "app")
    await _db.db.query("UPDATE payment_refunds SET refunded_at = '2026-11-03T18:00:00.000Z' WHERE payment_id = $1", [payment])
    october = await _month(api, teacher, "2026-10")
    assert (october["collectedCents"], october["refundedCents"], october["platformFeesCents"], october["netCents"]) == (4000, 0, 80, 3920)
    november = await _month(api, teacher, "2026-11")
    assert (november["collectedCents"], november["refundedCents"], november["platformFeesCents"], november["netCents"]) == (0, 1000, -20, -980)
    assert [(row["type"], row["amountCents"], row["platformFeeCents"], row["netCents"]) for row in november["rows"]] == [("refund", -1000, -20, -980)]


async def test_refund_recorded_once_across_app_and_processor(api: httpx.AsyncClient) -> None:
    teacher, _, bid, payment = await _paid_booking(api)
    cancelled = await api.post(f"/v1/bookings/{bid}/cancel", headers=await on_the_phone(teacher), json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:300]
    [row] = await _db.db.query("SELECT payment_intent_id AS intent FROM payments WHERE id = $1", [payment])
    await apply_processor_event(_db.db, "evt_refund_1", {"type": "payment.refunded", "paymentIntentId": row["intent"], "refundedCents": 4000}, "dev")
    ledger = await _db.db.query("SELECT amount_cents, source FROM payment_refunds WHERE payment_id = $1", [payment])
    assert [(r["amount_cents"], r["source"]) for r in ledger] == [(4000, "app")]
    [current] = await _db.db.query("SELECT to_char(refunded_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM') AS m FROM payment_refunds")
    assert (await _month(api, teacher, current["m"]))["refundedCents"] == 4000


async def test_processor_refund_recorded_by_difference(api: httpx.AsyncClient) -> None:
    _, _, _, payment = await _paid_booking(api)
    [row] = await _db.db.query("SELECT payment_intent_id AS intent FROM payments WHERE id = $1", [payment])
    await apply_processor_event(_db.db, "evt_a", {"type": "payment.refunded", "paymentIntentId": row["intent"], "refundedCents": 1500}, "dev")
    await apply_processor_event(_db.db, "evt_b", {"type": "payment.refunded", "paymentIntentId": row["intent"], "refundedCents": 2500}, "dev")
    ledger = await _db.db.query("SELECT amount_cents, source FROM payment_refunds WHERE payment_id = $1 ORDER BY refunded_at, amount_cents DESC", [payment])
    assert sorted(r["amount_cents"] for r in ledger) == [1000, 1500]
    assert {r["source"] for r in ledger} == {"processor"}


async def test_month_counts_outside_money_and_disputes(api: httpx.AsyncClient) -> None:
    teacher, _, _, payment = await _paid_booking(api)
    [row] = await _db.db.query("SELECT payment_intent_id AS intent FROM payments WHERE id = $1", [payment])
    await apply_processor_event(_db.db, "evt_dispute", {"type": "payment.disputed", "paymentIntentId": row["intent"]}, "dev")
    other = await money.lesson(teacher, methods=["cash"], priceCents=3500, title="Cash clinic", startTime="08:00")
    sam = await world.player("Sam Sam")
    other_made = await people.book(api, sam, other["session"]["id"], playerIds=[await _self(sam)], method="cash")
    marked = await api.post(f"/v1/coach/bookings/{other_made['booking']['id']}/mark-paid", headers=await on_the_phone(teacher), json={"method": "cash"})
    assert marked.status_code == 200, marked.text[:200]
    [current] = await _db.db.query("SELECT to_char(now() AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM') AS m")
    report = await _month(api, teacher, current["m"])
    assert (report["collectedCents"], report["disputedCents"], report["paidOutsideCents"], report["netCents"]) == (7500, 4000, 3500, 7420)
    assert sorted(row["type"] for row in report["rows"]) == ["dispute", "paid_outside", "payment"]


async def test_month_counts_booked_attended_and_missed(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    [current] = await _db.db.query("SELECT to_char((now() AT TIME ZONE 'America/Los_Angeles') - interval '1 month', 'YYYY-MM') AS m")
    sessions = []
    for n in range(3):
        batch = await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["venmo"], audience="all", startTime=f"{8 + n:02d}:00")
        sessions.append(batch["session"])
    maya = await world.player("Maya Chen")
    bids = []
    for session in sessions:
        made = await people.book(api, maya, session["id"], playerIds=[await _self(maya)], method="venmo")
        bids.append(made["booking"]["id"])
    for n, session in enumerate(sessions):
        await _db.db.query(
            "UPDATE sessions SET starts_at = ($2 || '-10 10:00')::timestamp AT TIME ZONE 'America/Los_Angeles' "
            "+ make_interval(hours => $3), ends_at = ($2 || '-10 11:00')::timestamp AT TIME ZONE 'America/Los_Angeles' "
            "+ make_interval(hours => $3) WHERE id = $1",
            [session["id"], current["m"], n * 2],
        )
    coach = await on_the_phone(teacher)
    for bid, outcome in ((bids[0], "attended"), (bids[1], "no_show")):
        done = await api.put(f"/v1/coach/bookings/{bid}/attendance", headers=coach, json={"outcome": outcome})
        assert done.status_code == 200, done.text[:200]
    assert (await _month(api, teacher, current["m"]))["sessionsCount"] == 3


async def test_month_is_scoped_validated_and_leaves_summary(api: httpx.AsyncClient) -> None:
    teacher, _, _, _ = await _paid_booking(api)
    other = await world.coach("Coach Bo")
    [current] = await _db.db.query("SELECT to_char(now() AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM') AS m")
    assert (await _month(api, other, current["m"]))["rows"] == []
    assert refusal(await api.get("/v1/coach/money/months/2026-13", headers=await on_the_phone(teacher)))[0] == 422
    assert (await api.get(f"/v1/coach/money/months/{current['m']}", headers=await on_the_phone(await world.player("May May")))).status_code == 403
    summary = await api.get("/v1/coach/money/summary", headers=await on_the_phone(teacher))
    assert summary.status_code == 200, summary.text[:200]
    assert (summary.json()["collectedCents"], summary.json()["feesCents"]) == (4000, 80)
    assert (await _month(api, teacher, current["m"]))["firstMonth"] == current["m"]
