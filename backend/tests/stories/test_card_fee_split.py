import re

import httpx

from app.core import db as _db
from app.shared.fees import processing_fee_cents
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _card_teacher(api: httpx.AsyncClient) -> tuple[dict, dict]:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach), json={})
    assert connected.status_code == 200, connected.text[:200]
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return teacher, coach


async def test_card_order_splits_the_fee_across_members(api: httpx.AsyncClient) -> None:
    teacher, _ = await _card_teacher(api)
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["card"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Kid One", 2015)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    [mine] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    made = await api.post(
        "/v1/bookings", headers=await on_the_phone(parent), json={"sessionId": session["id"], "playerIds": [mine["id"], junior["id"]], "method": "card"}
    )
    assert made.status_code == 201, made.text[:200]
    fee = processing_fee_cents(8000)
    assert made.json()["order"]["totalCents"] == 8000 + fee
    shares = await _db.db.query("SELECT fee_share_cents AS share FROM bookings WHERE order_id = $1 ORDER BY order_position", [made.json()["order"]["id"]])
    assert [row["share"] for row in shares] != [None, None]
    assert sum(row["share"] for row in shares) == fee
