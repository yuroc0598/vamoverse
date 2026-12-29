import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import camper, card_coach


async def test_held_checkout_ignores_a_cancelled_day(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    start = date.fromisoformat(world.today()) + timedelta(days=14)
    days = [(start + timedelta(days=i)).isoformat() for i in range(5)]
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Held Camp",
            "capacity": 10,
            "schedule": {"startDate": days[0], "endDate": days[4], "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["card"],
            "options": [
                {"label": "Whole week", "priceCents": 40000},
                {"label": "First 3 days", "priceCents": 25000, "dates": days[:3]},
            ],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    first3_id, first_day = detail["options"][1]["id"], detail["days"][0]["id"]

    maya_headers, maya_player = await camper(api, "Maya Chen")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": first3_id, "playerId": maya_player, "photoConsent": True, "method": "card"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    reg_id, checkout_url = placed.json()["registration"]["id"], placed.json()["checkoutUrl"]

    gone = await api.post(f"/v1/host/events/{event_id}/days/{first_day}/cancel", headers=keyed(coach_headers), json={"reason": "Rain"})
    assert gone.is_success, gone.text[:200]
    held = (await api.get(f"/v1/registrations/{reg_id}", headers=maya_headers)).json()["registration"]
    assert (held["status"], held["priceCents"]) == ("held", 16667)
    [note] = await database.query("SELECT body FROM notifications WHERE kind = 'event.day_cancelled'")
    assert "The price is now $166.67." in note["body"]

    payment = re.search(r"id=(pay_[0-9a-f]+)", checkout_url).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    [dead] = await database.query("SELECT status FROM payments WHERE id = $1", [payment])
    assert dead["status"] == "canceled"
    assert (await api.get(f"/v1/registrations/{reg_id}", headers=maya_headers)).json()["registration"]["status"] == "held"
    fresh = await api.post(f"/v1/registrations/{reg_id}/checkout", headers=keyed(maya_headers), json={})
    assert fresh.status_code == 200, fresh.text[:200]
    new_payment = re.search(r"id=(pay_[0-9a-f]+)", fresh.json()["checkoutUrl"]).group(1)
    assert new_payment != payment
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": new_payment})
    [pay] = await database.query("SELECT amount_cents, refund_requested_cents FROM payments WHERE id = $1", [new_payment])
    assert (pay["amount_cents"], pay["refund_requested_cents"]) == (16667, 0)
    assert (await api.get(f"/v1/registrations/{reg_id}", headers=maya_headers)).json()["registration"]["status"] == "confirmed"
    options = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"]
    assert next(o["currentPriceCents"] for o in options if o["id"] == first3_id) == 16667
