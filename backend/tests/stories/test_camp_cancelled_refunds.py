import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def _card_coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> tuple[dict[str, str], str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), name), name)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    [row] = await db.db.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = $1)", [name])
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-rivera' WHERE id = $1", [row["id"]])
    return coach_headers, row["id"]


async def _camper(api: httpx.AsyncClient, name: str) -> tuple[dict[str, str], str]:
    player_headers = await onboard_player(api, await signup(api, fresh_phone(), name), name)
    [me] = (await api.get("/v1/players", headers=player_headers)).json()["items"]
    return player_headers, me["id"]


async def test_a_camp_is_cancelled_and_card_and_venmo_are_sent_back(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _card_coach(api)
    start = (date.today() + timedelta(days=2)).isoformat()
    end = (date.today() + timedelta(days=4)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Summer Camp",
            "capacity": 20,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 0, "lateRefundPct": 0},
            "methods": ["card", "venmo"],
            "options": [{"label": "Whole camp", "priceCents": 2000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id, option_id = created.json()["event"]["id"], created.json()["options"][0]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))
    assert published.is_success, published.text[:200]

    card_headers, card_id = await _camper(api, "Card Camper")
    placed_card = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(card_headers),
        json={"optionId": option_id, "playerId": card_id, "photoConsent": True, "method": "card"},
    )
    assert placed_card.status_code == 201, placed_card.text[:300]
    card_payment = re.search(r"id=(pay_[0-9a-f]+)", placed_card.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": card_payment})

    venmo_headers, venmo_id = await _camper(api, "Venmo Camper")
    placed_venmo = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(venmo_headers),
        json={"optionId": option_id, "playerId": venmo_id, "photoConsent": True, "method": "venmo"},
    )
    assert placed_venmo.status_code == 201, placed_venmo.text[:300]
    venmo_reg = placed_venmo.json()["registration"]["id"]
    sent = await api.post(f"/v1/registrations/{venmo_reg}/mark-sent", headers=keyed(venmo_headers), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]

    asked = await api.post(f"/v1/registrations/{venmo_reg}/cancel", headers=keyed(venmo_headers), json={})
    assert asked.status_code == 200, asked.text[:300]
    confirmed = await api.post(f"/v1/host/registrations/{venmo_reg}/refund-sent", headers=keyed(coach_headers), json={})
    assert confirmed.status_code == 200, confirmed.text[:300]

    cancelled = await api.post(f"/v1/host/events/{event_id}/cancel", headers=keyed(coach_headers), json={"reason": "Rain"})
    assert cancelled.status_code == 200, cancelled.text[:300]
    [card_back] = await database.query(
        "SELECT status, (SELECT coalesce(sum(amount_cents), 0) FROM payment_refunds WHERE payment_id = $1) AS back FROM payments WHERE id = $1",
        [card_payment],
    )
    assert (card_back["status"], card_back["back"]) == ("refunded", 2000)
