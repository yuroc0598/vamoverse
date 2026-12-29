import asyncio
import re
from datetime import date, timedelta
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import camper, card_coach


async def test_repeated_switch_moves_once(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    start = date.fromisoformat(world.today()) + timedelta(days=14)
    days = [(start + timedelta(days=i)).isoformat() for i in range(5)]
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Race Camp",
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

    key = uuid4().hex
    body = {"toOptionId": whole_id, "refund": "full"}

    async def move() -> httpx.Response:
        return await api.post(f"/v1/host/registrations/{old_id}/move", headers={**coach_headers, "Idempotency-Key": key}, json=body)

    first_resp, second_resp = await asyncio.gather(move(), move())
    done = first_resp if first_resp.is_success else second_resp
    busy = second_resp if first_resp.is_success else first_resp
    assert done.is_success, done.text[:200]
    assert (busy.status_code, busy.json()["error"]["details"]["reason"]) == (409, "still_running")
    retry = await api.post(f"/v1/host/registrations/{old_id}/move", headers={**coach_headers, "Idempotency-Key": key}, json=body)
    assert retry.is_success, retry.text[:200]
    first = done.json()
    assert retry.json() == first
    assert first["refundedCents"] == 25778
    third = await api.post(f"/v1/host/registrations/{old_id}/move", headers=keyed(coach_headers), json=body)
    assert third.is_success, third.text[:200]
    assert third.json()["registration"]["registrationId"] == first["registration"]["registrationId"]

    regs = await database.query("SELECT id FROM event_registrations WHERE player_id = $1", [maya_player])
    assert len(regs) == 2
    [pay] = await database.query("SELECT refund_requested_cents FROM payments WHERE registration_id = $1", [old_id])
    assert pay["refund_requested_cents"] == 25000
    moved = await database.query("SELECT count(*)::int AS n FROM notifications WHERE kind = 'event.moved'")
    assert moved[0]["n"] == 1
