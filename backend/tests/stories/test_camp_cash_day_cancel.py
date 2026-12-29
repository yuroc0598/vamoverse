from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import camper, card_coach


async def test_cancelled_day_lowers_what_cash_owes(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    start = date.fromisoformat(world.today()) + timedelta(days=14)
    days = [(start + timedelta(days=i)).isoformat() for i in range(5)]
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Cash Camp",
            "capacity": 10,
            "schedule": {"startDate": days[0], "endDate": days[4], "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["cash"],
            "options": [{"label": "Whole week", "priceCents": 40000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    option_id, day_id = detail["options"][0]["id"], detail["days"][1]["id"]

    bea_headers, bea_player = await camper(api, "Bea Okafor")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(bea_headers),
        json={"optionId": option_id, "playerId": bea_player, "photoConsent": True, "method": "cash"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    reg_id = placed.json()["registration"]["id"]

    gone = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/cancel", headers=keyed(coach_headers), json={"reasonKey": "weather"})
    assert gone.is_success, gone.text[:200]
    assert gone.json()["owedReducedCents"] == 8000
    after = (await api.get(f"/v1/registrations/{reg_id}", headers=bea_headers)).json()
    assert after["balanceDueCents"] == 32000
