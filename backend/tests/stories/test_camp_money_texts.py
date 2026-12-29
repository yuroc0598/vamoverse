import re

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import camper, card_coach


async def test_money_lines_show_fee_and_refunds(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    start = world.in_days(14)
    end = world.in_days(18)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Money Camp",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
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
    option_id, last_day = detail["options"][0]["id"], detail["days"][4]["id"]

    maya_headers, maya_player = await camper(api, "Maya Chen")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": option_id, "playerId": maya_player, "photoConsent": True, "method": "card"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    reg_id = placed.json()["registration"]["id"]
    payment = re.search(r"id=(pay_[0-9a-f]+)", placed.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})

    removed = await api.post(f"/v1/host/registrations/{reg_id}/remove", headers=keyed(coach_headers), json={"refund": "full"})
    assert removed.is_success, removed.text[:200]
    assert (await api.get(f"/v1/registrations/{reg_id}", headers=maya_headers)).json()["refundedCents"] == 41226

    bea_headers, bea_player = await camper(api, "Bea Okafor")
    placed2 = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(bea_headers),
        json={"optionId": option_id, "playerId": bea_player, "photoConsent": True, "method": "card"},
    )
    assert placed2.status_code in (200, 201), placed2.text[:300]
    reg2 = placed2.json()["registration"]["id"]
    payment2 = re.search(r"id=(pay_[0-9a-f]+)", placed2.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment2})

    gone = await api.post(f"/v1/host/events/{event_id}/days/{last_day}/cancel", headers=keyed(coach_headers), json={"reasonKey": "weather"})
    assert gone.is_success, gone.text[:200]
    lines = (await api.get(f"/v1/registrations/{reg2}", headers=bea_headers)).json()
    assert (lines["paidCents"], lines["refundedCents"]) == (41226, 8246)

    cancelled = await api.post(f"/v1/host/events/{event_id}/cancel", headers=keyed(coach_headers), json={"reason": "Rain"})
    assert cancelled.is_success, cancelled.text[:200]
    after = (await api.get(f"/v1/registrations/{reg2}", headers=bea_headers)).json()
    assert (after["paidCents"], after["refundedCents"]) == (41226, 41226)
