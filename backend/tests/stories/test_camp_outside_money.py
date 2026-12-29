from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import camper, card_coach


async def test_outside_money_notices_name_amounts(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api, "Coach Alex")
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
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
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
    whole_id = detail["options"][0]["id"]
    first3_id = detail["options"][1]["id"]
    last_day = detail["days"][4]["id"]

    bea_headers, bea_player = await camper(api, "Bea Okafor")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(bea_headers),
        json={"optionId": whole_id, "playerId": bea_player, "photoConsent": True, "method": "cash"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    reg_id = placed.json()["registration"]["id"]
    marked = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(coach_headers), json={"method": "cash"})
    assert marked.is_success, marked.text[:200]

    terms = (await api.get(f"/v1/registrations/{reg_id}", headers=bea_headers)).json()["cancelTerms"]
    assert terms["summary"] == "Full refund. Coach sends $400 back in cash."

    gone = await api.post(f"/v1/host/events/{event_id}/days/{last_day}/cancel", headers=keyed(coach_headers), json={"reasonKey": "weather"})
    assert gone.is_success, gone.text[:200]
    [family_note] = await database.query("SELECT body FROM notifications WHERE kind = 'event.day_cancelled'")
    assert "Coach sends $80 back in cash." in family_note["body"]
    [coach_note] = await database.query("SELECT body FROM notifications WHERE kind = 'event.money_back'")
    assert "Send them $80 back" in coach_note["body"]
    [paid] = await database.query("SELECT paid_external_cents, payment_status FROM event_registrations WHERE id = $1", [reg_id])
    assert (paid["paid_external_cents"], paid["payment_status"]) == (32000, "paid_external")

    moved = await api.post(f"/v1/host/registrations/{reg_id}/move", headers=keyed(coach_headers), json={"toOptionId": first3_id, "refund": "full"})
    assert moved.is_success, moved.text[:200]
    [moved_note] = await database.query("SELECT body FROM notifications WHERE kind = 'event.moved' ORDER BY created_at DESC LIMIT 1")
    assert "Coach sends $320 back in cash." in moved_note["body"] and "$250 to pay for First 3 days in cash." in moved_note["body"]
    again = await database.query("SELECT body FROM notifications WHERE kind = 'event.money_back'")
    assert len(again) == 2
