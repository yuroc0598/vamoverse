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
    return coach_headers, provider


async def _camper(api: httpx.AsyncClient, name: str) -> tuple[dict[str, str], str]:
    player_headers = await onboard_player(api, await signup(api, fresh_phone(), name), name)
    [me] = (await api.get("/v1/players", headers=player_headers)).json()["items"]
    return player_headers, me["id"]


async def _pay_card(api: httpx.AsyncClient, event_id: str, option_id: str, name: str) -> tuple[dict[str, str], str]:
    headers, player_id = await _camper(api, name)
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(headers),
        json={"optionId": option_id, "playerId": player_id, "photoConsent": True, "method": "card"},
    )
    assert placed.status_code == 201, placed.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", placed.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    return headers, placed.json()["registration"]["id"]


async def test_a_signup_keeps_the_refund_settings_it_was_bought_with(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _card_coach(api)
    start = (date.today() + timedelta(days=2)).isoformat()
    end = (date.today() + timedelta(days=4)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Camp",
            "capacity": 20,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 1, "lateRefundPct": 50},
            "methods": ["card"],
            "options": [{"label": "Whole camp", "priceCents": 10000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id, option_id = created.json()["event"]["id"], created.json()["options"][0]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))
    assert published.is_success, published.text[:200]

    first_headers, first_id = await _pay_card(api, event_id, option_id, "First Camper")
    detail = await api.get(f"/v1/registrations/{first_id}", headers=first_headers)
    assert detail.is_success, detail.text[:200]
    assert detail.json()["cancelTerms"]["refundCents"] == 10000
    [row] = await db.db.query(
        "SELECT refund_full_days_before AS full, refund_late_pct AS pct, refund_first_day_id AS day FROM event_registrations WHERE id = $1",
        [first_id],
    )
    assert (row["full"], row["pct"]) == (1, 50)
    assert row["day"] is not None

    edited = await api.patch(
        f"/v1/host/events/{event_id}",
        headers=keyed(coach_headers),
        json={"refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0}},
    )
    assert edited.is_success, edited.text[:300]
    assert edited.json()["event"]["refund"] == {"fullRefundDaysBefore": 7, "lateRefundPct": 0}

    detail = await api.get(f"/v1/registrations/{first_id}", headers=first_headers)
    assert detail.is_success, detail.text[:200]
    assert detail.json()["cancelTerms"]["refundCents"] == 10000

    second_headers, second_id = await _pay_card(api, event_id, option_id, "Second Camper")
    detail = await api.get(f"/v1/registrations/{second_id}", headers=second_headers)
    assert detail.is_success, detail.text[:200]
    assert detail.json()["cancelTerms"]["refundCents"] == 0

    cancelled = await api.post(f"/v1/registrations/{second_id}/cancel", headers=keyed(second_headers))
    assert cancelled.is_success, cancelled.text[:300]
    [refunds] = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE registration_id = $1 AND refund_requested_cents > 0", [second_id])
    assert refunds["n"] == 0
