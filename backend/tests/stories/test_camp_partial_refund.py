import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import camper, card_coach


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str], start: str, title: str) -> tuple[str, str]:
    end = (date.fromisoformat(start) + timedelta(days=4)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": title,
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
    return event_id, option_id


async def _paid(api: httpx.AsyncClient, event_id: str, option_id: str, name: str) -> str:
    headers, player_id = await camper(api, name)
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(headers),
        json={"optionId": option_id, "playerId": player_id, "photoConsent": True, "method": "card"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", placed.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    return placed.json()["registration"]["id"]


async def test_partial_policy_refund_keeps_the_fee(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    late_start = world.in_days(3)
    late_id, late_option = await _camp(api, coach_headers, late_start, "Late Camp")
    maya_reg = await _paid(api, late_id, late_option, "Maya Chen")

    [row] = (await api.get(f"/v1/host/events/{late_id}/registrations", headers=coach_headers)).json()["items"]
    assert row["refundOptions"] == {
        "full": "Full refund: $412.26 back to their card",
        "policy": "Per policy (50%): $200 back to their card",
        "none": "No refund",
    }
    removed = await api.post(f"/v1/host/registrations/{maya_reg}/remove", headers=keyed(coach_headers), json={"refund": "policy"})
    assert removed.is_success, removed.text[:200]
    [payment] = await database.query("SELECT refunded_cents, fee_refunded_cents FROM payments WHERE registration_id = $1", [maya_reg])
    assert (payment["refunded_cents"], payment["fee_refunded_cents"]) == (20000, 0)

    early_start = world.in_days(14)
    early_id, early_option = await _camp(api, coach_headers, early_start, "Early Camp")
    bea_reg = await _paid(api, early_id, early_option, "Bea Okafor")
    [early_row] = (await api.get(f"/v1/host/events/{early_id}/registrations", headers=coach_headers)).json()["items"]
    assert early_row["refundOptions"] == {"full": "Full refund: $412.26 back to their card", "policy": None, "none": "No refund"}
    done = await api.post(f"/v1/host/registrations/{bea_reg}/remove", headers=keyed(coach_headers), json={"refund": "full"})
    assert done.json()["refundedCents"] == 41226
