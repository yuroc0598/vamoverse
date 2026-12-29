import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import camper, card_coach


async def test_switch_refunds_old_and_charges_new_in_full(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    start = date.fromisoformat(world.today()) + timedelta(days=14)
    days = [(start + timedelta(days=i)).isoformat() for i in range(5)]
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Switch Camp",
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
    whole_id = detail["options"][0]["id"]
    first3_id = detail["options"][1]["id"]

    maya_headers, maya_player = await camper(api, "Maya Chen")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": first3_id, "playerId": maya_player, "photoConsent": True, "method": "card"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    old_id = placed.json()["registration"]["id"]
    payment = re.search(r"id=(pay_[0-9a-f]+)", placed.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})

    targets = (await api.get(f"/v1/host/registrations/{old_id}/move-targets", headers=coach_headers)).json()["targets"]
    [whole] = [t for t in targets if t["optionId"] == whole_id]
    assert whole["refundOptions"] == {"full": "Full refund: $257.78 back to their card", "policy": None, "none": "No refund"}

    moved = await api.post(f"/v1/host/registrations/{old_id}/move", headers=keyed(coach_headers), json={"toOptionId": whole_id, "refund": "policy"})
    assert moved.is_success, moved.text[:200]
    assert moved.json()["refundedCents"] == 25778
    [pay] = await database.query("SELECT amount_cents, refund_requested_cents FROM payments WHERE registration_id = $1", [old_id])
    assert (pay["amount_cents"], pay["refund_requested_cents"]) == (25000, 25000)
    fresh = (await api.get(f"/v1/registrations/{moved.json()['registration']['registrationId']}", headers=maya_headers)).json()
    assert (fresh["balanceDueCents"], fresh["canPayBalance"], fresh["payByCard"]["amountCents"]) == (40000, True, 40000)
    [note] = await database.query("SELECT title, body FROM notifications WHERE kind = 'event.moved'")
    assert (note["title"], note["body"]) == (
        "Alex moved Maya from First 3 days to Whole week.",
        "Switch Camp. $257.78 is on its way back to you. $400 to pay for Whole week.",
    )
