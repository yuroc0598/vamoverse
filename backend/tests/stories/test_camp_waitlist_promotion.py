from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def _self_id(api: httpx.AsyncClient, headers: dict[str, str]) -> str:
    players = (await api.get("/v1/players", headers=headers)).json()["items"]
    return next(p["id"] for p in players if p["guardianUserId"] is None)


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> tuple[str, str, str]:
    start = date.fromisoformat(world.today()) + timedelta(days=2)
    days = [(start + timedelta(days=i)).isoformat() for i in range(5)]
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Seat Camp",
            "capacity": 1,
            "schedule": {"startDate": days[0], "endDate": days[4], "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [
                {"label": "Whole week", "priceCents": 0},
                {"label": "First 3 days", "priceCents": 0, "dates": days[:3]},
            ],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    return event_id, detail["options"][0]["id"], detail["options"][1]["id"]


async def test_cancel_promotes_the_waitlist_in_order(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    await api.patch("/v1/coach/pay-methods", headers=coach_headers, json={"venmoHandle": "alex-tennis", "takesCash": True})
    event_id, whole_id, first3_id = await _camp(api, coach_headers)
    people = []
    for name in ("Ann", "Bea", "Cat"):
        headers = await onboard_player(api, await signup(api, fresh_phone(), f"{name} Lee"), f"{name} Lee")
        people.append((headers, await _self_id(api, headers)))
    (ann_headers, ann_player), (bea_headers, bea_player), (cat_headers, cat_player) = people

    async def register(headers: dict[str, str], option_id: str, player_id: str) -> str:
        placed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers=keyed(headers),
            json={"optionId": option_id, "playerId": player_id, "photoConsent": True},
        )
        assert placed.status_code in (200, 201), placed.text[:300]
        return placed.json()["registration"]["id"]

    ann_reg = await register(ann_headers, first3_id, ann_player)
    bea_reg = await register(bea_headers, whole_id, bea_player)
    cat_reg = await register(cat_headers, first3_id, cat_player)
    states = [
        (await api.get(f"/v1/registrations/{r}", headers=h)).json()["registration"]["status"]
        for r, h in ((ann_reg, ann_headers), (bea_reg, bea_headers), (cat_reg, cat_headers))
    ]
    assert states == ["confirmed", "waitlisted", "waitlisted"]

    left = await api.post(f"/v1/registrations/{ann_reg}/cancel", headers=keyed(ann_headers), json={})
    assert left.is_success, left.text[:200]

    async def mine(headers: dict[str, str]) -> str | None:
        items = (await api.get("/v1/registrations", headers=headers)).json()["items"]
        return items[0]["status"] if items else None

    assert await mine(bea_headers) == "confirmed"
    assert await mine(cat_headers) == "waitlisted"
    [note] = await database.query("SELECT kind FROM notifications WHERE kind = 'event.waitlist_confirmed'")
    assert note["kind"] == "event.waitlist_confirmed"
