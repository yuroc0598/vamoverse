import httpx

from tests import world
from tests.stories import people


async def _camp_body() -> dict:
    return {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Camp",
        "audience": "adults",
        "capacity": 10,
        "schedule": {"startDate": world.in_days(10), "endDate": world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
    }


async def test_camp_with_a_way_to_pay_but_no_price_is_refused_at_publish(api: httpx.AsyncClient) -> None:
    _, coach = await people.coach()
    body = await _camp_body()
    body["methods"] = ["cash"]
    body["options"] = [{"label": "Whole camp", "priceCents": 0}]
    made = await api.post("/v1/host/events", headers=coach, json=body)
    assert made.status_code == 201, made.text[:300]
    published = await api.post(f"/v1/host/events/{made.json()['event']['id']}/publish", headers=coach, json={})
    assert published.status_code == 400, published.text[:300]
    assert published.json()["error"]["details"]["reason"] == "incomplete"
    assert published.json()["error"]["details"]["missing"] == ["price"]
    assert published.json()["error"]["message"] == "Set the price."


async def test_priced_camp_with_no_way_to_pay_is_refused(api: httpx.AsyncClient) -> None:
    _, coach = await people.coach()
    body = await _camp_body()
    body["methods"] = []
    body["options"] = [{"label": "Whole camp", "priceCents": 3000}]
    made = await api.post("/v1/host/events", headers=coach, json=body)
    assert made.status_code == 400, made.text[:300]
