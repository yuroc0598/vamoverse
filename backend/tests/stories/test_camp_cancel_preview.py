import re

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import camper, card_coach


async def test_day_cancel_preview_changes_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    start = world.in_days(14)
    end = world.in_days(18)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Preview Camp",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["card"],
            "options": [{"label": "Whole week", "priceCents": 40000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    option_id, last_day = detail["options"][0]["id"], detail["days"][4]["id"]

    maya_headers, maya_player = await camper(api, "Maya Chen")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": option_id, "playerId": maya_player, "photoConsent": True, "method": "card"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    reg_id = placed.json()["registration"]["id"]
    payment = re.search(r"id=(pay_[0-9a-f]+)", placed.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})

    async def counts() -> tuple:
        [notes] = await database.query("SELECT count(*)::int AS n FROM notifications")
        refunds = await database.query("SELECT refund_requested_cents, fee_refund_requested_cents FROM payments WHERE registration_id = $1", [reg_id])
        return (notes["n"], [(r["refund_requested_cents"], r["fee_refund_requested_cents"]) for r in refunds])

    before = await counts()
    preview = await api.get(f"/v1/host/events/{event_id}/days/{last_day}/cancel-preview", headers=coach_headers)
    assert preview.is_success, preview.text[:200]
    assert preview.json()["refundedCents"] == 8246
    assert (await counts()) == before
    days = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["days"]
    assert [d["id"] for d in days if d["status"] == "scheduled"] == [d["id"] for d in days]
    missing = await api.get(f"/v1/host/events/{event_id}/days/evd_missing/cancel-preview", headers=coach_headers)
    assert missing.status_code == 404, missing.text[:200]
    assert (await counts()) == before
