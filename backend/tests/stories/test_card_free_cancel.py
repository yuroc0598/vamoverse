import re

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def test_card_free_cancel_returns_price_and_fee(api: httpx.AsyncClient, database: _db.Db) -> None:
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
    cancelled = await api.post(f"/v1/bookings/{bid}/cancel", headers=await on_the_phone(parent), json={})
    assert cancelled.status_code == 200, cancelled.text[:200]
    assert cancelled.json()["booking"]["status"] == "cancelled"
    [row] = await database.query(
        "SELECT (SELECT status FROM payments WHERE id = $1) AS payment,"
        " (SELECT coalesce(sum(amount_cents), 0) FROM payment_refunds WHERE payment_id = $1) AS back",
        [payment],
    )
    assert (row["payment"], row["back"]) == ("refunded", 4000)
    assert cancelled.json()["summary"] == "Full refund: $41.51 back to your card."
