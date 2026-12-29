import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import camper, card_coach


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> tuple[str, str, list[str]]:
    start = date.fromisoformat(world.today()) + timedelta(days=14)
    days = [(start + timedelta(days=i)).isoformat() for i in range(5)]
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Split Camp",
            "capacity": 10,
            "schedule": {"startDate": days[0], "endDate": days[4], "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["card"],
            "options": [{"label": "Whole week", "priceCents": 40000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    return event_id, detail["options"][0]["id"], [d["id"] for d in detail["days"]]


async def test_two_cancelled_days_split_the_price(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id, day_ids = await _camp(api, coach_headers)
    maya_headers, maya_player = await camper(api, "Maya Chen")
    bea_headers, bea_player = await camper(api, "Bea Okafor")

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

    held_headers, held_player = await camper(api, "Hal Held")
    held_placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(held_headers),
        json={"optionId": option_id, "playerId": held_player, "photoConsent": True, "method": "card"},
    )
    assert held_placed.status_code in (200, 201), held_placed.text[:300]
    maya_reg = await paid(maya_headers, maya_player)
    bea_reg = await paid(bea_headers, bea_player)

    for day_id in day_ids[:2]:
        gone = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/cancel", headers=keyed(coach_headers), json={"reason": "Rain"})
        assert gone.is_success, gone.text[:200]
    prices = await database.query(
        "SELECT price_cents FROM event_registrations WHERE id IN ($1, $2, $3)", [held_placed.json()["registration"]["id"], maya_reg, bea_reg]
    )
    assert sorted(p["price_cents"] for p in prices) == [24000, 24000, 24000]
    [pay] = await database.query("SELECT refund_requested_cents FROM payments WHERE registration_id = $1", [bea_reg])
    assert pay["refund_requested_cents"] == 16000
    terms = (await api.get(f"/v1/registrations/{bea_reg}", headers=bea_headers)).json()["cancelTerms"]
    assert terms["refundCents"] == 24000


async def test_days_say_what_can_still_cancel(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, _, day_ids = await _camp(api, coach_headers)
    [first] = await database.query("SELECT id FROM event_days WHERE id = $1", [day_ids[0]])
    await database.query("UPDATE event_days SET starts_at = now() - interval '1 hour' WHERE id = $1", [first["id"]])
    days = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["days"]
    assert [d["canCancel"] for d in days] == [False, True, True, True, True]
    sheet = (await api.get(f"/v1/host/events/{event_id}/days/{day_ids[1]}/attendance", headers=coach_headers)).json()
    assert sheet["timezone"] == "America/Los_Angeles"
