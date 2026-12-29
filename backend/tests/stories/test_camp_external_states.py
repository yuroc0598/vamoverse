from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import camper, card_coach


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> tuple[str, str, str, str]:
    start = date.fromisoformat(world.today()) + timedelta(days=14)
    days = [(start + timedelta(days=i)).isoformat() for i in range(5)]
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Outside Camp",
            "capacity": 10,
            "schedule": {"startDate": days[0], "endDate": days[4], "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["cash"],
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
    return event_id, detail["options"][0]["id"], detail["options"][1]["id"], detail["days"][3]["id"]


async def _state(database: db.Db, reg_id: str) -> tuple:
    [row] = await database.query("SELECT status, payment_status, price_cents, balance_due_cents FROM event_registrations WHERE id = $1", [reg_id])
    return (row["status"], row["payment_status"], row["price_cents"], row["balance_due_cents"])


async def test_cash_paid_survives_a_day_cancel(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, whole_id, _, day_id = await _camp(api, coach_headers)
    maya_headers, maya_player = await camper(api, "Maya Chen")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": whole_id, "playerId": maya_player, "photoConsent": True, "method": "cash"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    reg_id = placed.json()["registration"]["id"]
    marked = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(coach_headers), json={"method": "cash"})
    assert marked.is_success, marked.text[:200]
    gone = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/cancel", headers=keyed(coach_headers), json={"reason": "Rain"})
    assert gone.is_success, gone.text[:200]
    assert await _state(database, reg_id) == ("confirmed", "paid_external", 32000, None)


async def test_waived_survives_a_day_cancel(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, whole_id, _, day_id = await _camp(api, coach_headers)
    maya_headers, maya_player = await camper(api, "Maya Chen")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": whole_id, "playerId": maya_player, "photoConsent": True, "method": "cash"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    reg_id = placed.json()["registration"]["id"]
    waived = await api.post(f"/v1/host/registrations/{reg_id}/waive-fee", headers=keyed(coach_headers), json={})
    assert waived.is_success, waived.text[:200]
    gone = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/cancel", headers=keyed(coach_headers), json={"reason": "Rain"})
    assert gone.is_success, gone.text[:200]
    assert await _state(database, reg_id) == ("confirmed", "waived", 32000, None)
