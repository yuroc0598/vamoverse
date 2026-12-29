from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def _series(api: httpx.AsyncClient, headers: dict) -> str:
    start = world.in_days(2)
    created = await api.post(
        "/v1/coach/offerings",
        headers=headers,
        json={
            "kind": "group",
            "title": "Sunday Clinic",
            "capacity": 6,
            "priceCents": 3000,
            "methods": ["card", "venmo", "cash"],
            "audience": "adults",
            "acceptsCredits": True,
            "startDate": start,
            "startTime": "10:00",
            "durationMinutes": 60,
            "repeatWeekdays": [world.api_weekday(start)],
            "holidays": "keep",
            "endDate": world.in_days(60),
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    return created.json()["offering"]["id"]


async def test_stop_preview_groups_one_player_many_sessions_by_method(api: httpx.AsyncClient) -> None:
    teacher, headers = await help.coach("Coach Alex")
    await help.pay_methods(api, headers)
    await help.connect_card(api, teacher)
    maya, mine = await help.player("Maya Chen")
    offering_id = await _series(api, headers)
    sessions = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at, id LIMIT 4", [offering_id])
    assert len(sessions) == 4
    card = await help.book(api, maya, sessions[0]["id"], method="card")
    await help.pay_booking(api, card["bookings"][0]["id"], mine)
    venmo = await help.book(api, maya, sessions[1]["id"], method="venmo")
    sent = await api.post(f"/v1/bookings/{venmo['bookings'][0]['id']}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:300]
    cash = await help.book(api, maya, sessions[2]["id"], method="cash")
    assert cash["bookings"][0]["paymentStatus"] == "due"
    pack = await api.post(
        "/v1/coach/packages",
        headers={**headers, "Idempotency-Key": uuid4().hex},
        json={"name": "4 groups", "credits": 4, "priceCents": 10000, "durationMinutes": 60, "kinds": ["group"]},
    )
    assert pack.status_code == 201, pack.text[:300]
    bought = await api.post(f"/v1/packages/{pack.json()['id']}/purchases", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "cash"})
    assert bought.status_code == 201, bought.text[:300]
    [purchase] = (await api.get("/v1/package-purchases", headers=mine)).json()["items"]
    paid = await api.post(f"/v1/coach/package-purchases/{purchase['id']}/mark-paid", headers={**headers, "Idempotency-Key": uuid4().hex}, json={})
    assert paid.status_code == 200, paid.text[:200]
    credit = await api.post("/v1/bookings", headers=mine, json={"sessionId": sessions[3]["id"], "useCredit": True})
    assert credit.json()["bookings"][0]["paymentStatus"] == "credit", credit.text[:300]
    preview = await api.get(f"/v1/coach/offerings/{offering_id}/stop-preview", headers=headers)
    assert preview.status_code == 200, preview.text[:300]
    body = preview.json()["body"]
    assert "back on their package" in body
    assert "back on their card" in body
    assert "You send it by Venmo" in body
    assert "nothing to refund" in body
    _ = on_the_phone
