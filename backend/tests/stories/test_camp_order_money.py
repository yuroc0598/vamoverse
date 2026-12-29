from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _camp(api: httpx.AsyncClient, methods: list[str], price_cents: int, audience: str = "adults") -> tuple[dict, str, str]:
    teacher, headers = await people.coach("Coach Alex")
    await people.pay_methods(api, headers)
    await people.connect_card(api, teacher)
    made = await world.camp(
        teacher,
        title="Camp",
        methods=methods,
        audience=audience,
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        options=[{"label": "Whole camp", "priceCents": price_cents}],
        schedule={"startDate": world.in_days(10), "endDate": world.in_days(13), "startTime": "09:00", "endTime": "12:00"},
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 ORDER BY price_cents DESC LIMIT 1", [event_id])
    return headers, event_id, option["id"]


async def test_changing_a_marked_payment_to_an_unoffered_way_is_refused(api: httpx.AsyncClient) -> None:
    coach_headers, event_id, option_id = await _camp(api, ["venmo"], 4000)
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={"optionId": option_id, "playerId": await people.player_id(maya["userId"]), "photoConsent": True, "method": "venmo"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    reg_id = placed.json()["registration"]["id"]
    marked = await api.post(
        f"/v1/host/registrations/{reg_id}/mark-paid", headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"}
    )
    assert marked.status_code == 200, marked.text[:300]
    changed = await api.post(
        f"/v1/host/registrations/{reg_id}/change-paid", headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex}, json={"method": "zelle"}
    )
    assert (changed.status_code, changed.json()["error"]["details"]["reason"]) == (400, "method_not_accepted")
