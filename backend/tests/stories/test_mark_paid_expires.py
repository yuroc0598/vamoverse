import re

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _card_coach(api: httpx.AsyncClient) -> tuple[dict, dict]:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach), json={})
    assert connected.status_code == 200, connected.text[:200]
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return teacher, coach


async def test_mark_paid_cash_expires_the_open_card_checkout(api: httpx.AsyncClient) -> None:
    teacher, coach = await _card_coach(api)
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["card", "cash"], audience="all")
    session = {"id": await people.session_id(group["offering"]["id"])}
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Kid One", 2015)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    made = await api.post("/v1/bookings", headers=await on_the_phone(parent), json={"sessionId": session["id"], "playerIds": [junior["id"]], "method": "cash"})
    assert made.status_code == 201, made.text[:200]
    bid = made.json()["booking"]["id"]
    link = await api.post(f"/v1/bookings/{bid}/pay-balance", headers=await on_the_phone(parent), json={})
    assert link.status_code == 200, link.text[:200]
    [before] = await _db.db.query("SELECT status FROM payments WHERE mode = 'checkout' AND booking_id = $1", [bid])
    assert before["status"] == "pending"
    paid = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=keyed(coach), json={"method": "cash"})
    assert paid.status_code == 200, paid.text[:200]
    assert paid.json()["paymentStatus"] == "paid_external"
    [after] = await _db.db.query("SELECT status FROM payments WHERE mode = 'checkout' AND booking_id = $1", [bid])
    assert after["status"] != "pending"


async def test_host_mark_paid_cash_expires_the_open_card_checkout(api: httpx.AsyncClient) -> None:
    teacher, coach = await _card_coach(api)
    camp = await world.camp(teacher, methods=["card", "cash"], options=[{"label": "All three days", "priceCents": 30000}])
    person = await world.player("Leo Kim")
    signed = await world.registered(person, camp, method="cash")
    rid = signed["registration"]["id"]
    link = await api.post(f"/v1/registrations/{rid}/pay-balance", headers=await on_the_phone(person), json={})
    assert link.status_code == 200, link.text[:200]
    [before] = await _db.db.query("SELECT status FROM payments WHERE mode = 'checkout' AND registration_id = $1", [rid])
    assert before["status"] == "pending"
    paid = await api.post(f"/v1/host/registrations/{rid}/mark-paid", headers=keyed(coach), json={"method": "cash"})
    assert paid.status_code == 200, paid.text[:200]
    [after] = await _db.db.query("SELECT status FROM payments WHERE mode = 'checkout' AND registration_id = $1", [rid])
    assert after["status"] != "pending"
