from urllib.parse import parse_qs, urlsplit

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_player, signup
from tests.stories.people import camper, card_coach


async def test_signup_opens_only_for_family_hosts_or_link(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    start = world.in_days(14)
    end = world.in_days(18)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Access Camp",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "Whole week", "priceCents": 0}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"][0]["id"]

    maya_headers, maya_player = await camper(api, "Maya Chen")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": option_id, "playerId": maya_player, "photoConsent": True},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    reg_id = placed.json()["registration"]["id"]
    token = parse_qs(urlsplit(placed.json()["manageUrl"]).query)["t"][0]

    assert (await api.get(f"/v1/registrations/{reg_id}", headers=coach_headers)).json()["access"] == "host"
    other_headers = await onboard_player(api, await signup(api, fresh_phone(), "Other Person"), "Other Person")

    async def refused(headers: dict[str, str] | None, params: dict[str, str], status: int, reason: str | None) -> None:
        answer = await api.get(f"/v1/registrations/{reg_id}", headers=headers, params=params)
        assert answer.status_code == status, answer.text[:200]
        if reason is not None:
            assert answer.json()["error"]["details"]["reason"] == reason

    await refused({**other_headers, "X-Link-Token": token}, {}, 403, "booking_other_account")
    await refused(other_headers, {}, 404, None)
    await refused(None, {}, 401, None)
