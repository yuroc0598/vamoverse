import re

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def test_month_counts_outside_money_separately(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], audience="all")
    session = {"id": await people.session_id(group["offering"]["id"])}
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Kid One", 2015)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    made = await api.post("/v1/bookings", headers=await on_the_phone(parent), json={"sessionId": session["id"], "playerIds": [junior["id"]], "method": "cash"})
    assert made.status_code == 201, made.text[:200]
    bid = made.json()["booking"]["id"]
    paid = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=coach, json={"method": "cash"})
    assert paid.status_code == 200, paid.text[:200]
    month = await api.get(f"/v1/coach/money/months/{world.today()[:7]}", headers=coach)
    assert month.status_code == 200, month.text[:200]
    body = month.json()
    assert (body["collectedCents"], body["paidOutsideCents"], body["paidOutsideCount"], body["processingFeesCents"]) == (4000, 4000, 1, 0)


async def test_month_splits_collection_and_refund(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach), json={})
    assert connected.status_code == 200, connected.text[:200]
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["card"], audience="all", startDate=world.in_days(9))
    session = {"id": await people.session_id(group["offering"]["id"])}
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Kid One", 2015)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    made = await api.post("/v1/bookings", headers=await on_the_phone(parent), json={"sessionId": session["id"], "playerIds": [junior["id"]], "method": "card"})
    assert made.status_code == 201, made.text[:200]
    bid = made.json()["booking"]["id"]
    link = await api.post(f"/v1/bookings/{bid}/checkout", headers=await on_the_phone(parent), json={})
    assert link.status_code == 200, link.text[:200]
    payment = re.search(r"id=(pay_[0-9a-f]+)", link.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    await _db.db.query("UPDATE payments SET paid_at = '2026-11-15T12:00:00+00:00' WHERE id = $1", [payment])
    cancelled = await api.post(f"/v1/bookings/{bid}/cancel", headers=await on_the_phone(parent), json={})
    assert cancelled.status_code == 200, cancelled.text[:200]
    november = await api.get("/v1/coach/money/months/2026-11", headers=coach)
    assert november.status_code == 200, november.text[:200]
    november = november.json()
    assert (november["collectedCents"], november["refundedCents"], november["processingFeesCents"]) == (4000, 0, 151)
    december = await api.get(f"/v1/coach/money/months/{world.today()[:7]}", headers=coach)
    assert december.status_code == 200, december.text[:200]
    december = december.json()
    assert (december["collectedCents"], december["refundedCents"]) == (0, 4000)
