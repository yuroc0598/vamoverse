import re

import httpx

from app.core import db
from app.domains.events.service import waitlist as waitlist_svc
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import camper, card_coach


async def test_cancel_offers_the_spot_then_releases_it(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    start = world.in_days(14)
    end = world.in_days(18)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Offer Camp",
            "capacity": 1,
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

    ann_headers, ann_player = await camper(api, "Ann Lee")
    bea_headers, bea_player = await camper(api, "Bea Lee")

    async def register(headers: dict[str, str], player_id: str) -> dict:
        placed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers=keyed(headers),
            json={"optionId": option_id, "playerId": player_id, "photoConsent": True, "method": "card"},
        )
        assert placed.status_code in (200, 201), placed.text[:300]
        return placed.json()

    ann = await register(ann_headers, ann_player)
    assert ann["registration"]["status"] == "held"
    payment = re.search(r"id=(pay_[0-9a-f]+)", ann["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert (await api.get(f"/v1/registrations/{ann['registration']['id']}", headers=ann_headers)).json()["registration"]["status"] == "confirmed"

    bea = await register(bea_headers, bea_player)
    assert bea["registration"]["status"] == "waitlisted"

    left = await api.post(f"/v1/registrations/{ann['registration']['id']}/cancel", headers=keyed(ann_headers), json={})
    assert left.is_success, left.text[:200]
    assert (await api.get(f"/v1/registrations/{bea['registration']['id']}", headers=bea_headers)).json()["registration"]["status"] == "offered"

    await database.query("UPDATE event_registrations SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [bea["registration"]["id"]])
    await waitlist_svc.expire_registration_holds(database)
    assert (await api.get(f"/v1/registrations/{bea['registration']['id']}", headers=bea_headers)).json()["registration"]["status"] == "expired"
