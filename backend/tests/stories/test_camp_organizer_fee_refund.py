import re

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import camper, card_coach


async def test_organizer_refund_returns_the_card_fee(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    start = world.in_days(14)
    end = world.in_days(18)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Fee Camp",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card"],
            "options": [{"label": "Whole week", "priceCents": 40000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"][0]["id"]

    async def paid(headers: dict[str, str], player_id: str) -> str:
        placed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers=keyed(headers),
            json={"optionId": option_id, "playerId": player_id, "photoConsent": True, "method": "card"},
        )
        assert placed.status_code in (200, 201), placed.text[:300]
        payment = re.search(r"id=(pay_[0-9a-f]+)", placed.json()["checkoutUrl"]).group(1)
        await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
        return placed.json()["registration"]["id"]

    maya_headers, maya_player = await camper(api, "Maya Chen")
    bea_headers, bea_player = await camper(api, "Bea Okafor")
    maya_reg = await paid(maya_headers, maya_player)
    bea_reg = await paid(bea_headers, bea_player)

    full = await api.post(f"/v1/host/registrations/{maya_reg}/remove", headers=keyed(coach_headers), json={"refund": "full"})
    assert full.is_success, full.text[:200]
    policy = await api.post(f"/v1/host/registrations/{bea_reg}/remove", headers=keyed(coach_headers), json={"refund": "policy"})
    assert policy.is_success, policy.text[:200]

    rows = await database.query(
        "SELECT registration_id, refunded_cents, processing_fee_cents, fee_refunded_cents FROM payments WHERE registration_id IN ($1, $2)",
        [maya_reg, bea_reg],
    )
    of = {row["registration_id"]: row for row in rows}
    assert (of[maya_reg]["refunded_cents"], of[maya_reg]["processing_fee_cents"], of[maya_reg]["fee_refunded_cents"]) == (40000, 1226, 1226)
    assert (of[bea_reg]["refunded_cents"], of[bea_reg]["fee_refunded_cents"]) == (40000, 1226)
