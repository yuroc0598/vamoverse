import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import camper, card_coach


async def test_camp_chat_reaches_families_and_their_direct(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    start = world.in_days(14)
    end = world.in_days(18)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Chat Camp",
            "audience": "adults",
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
    [coach] = await database.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")

    maya_headers, maya_player = await camper(api, "Maya Chen")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": option_id, "playerId": maya_player, "photoConsent": True},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    reg_id = placed.json()["registration"]["id"]

    group = await api.post("/v1/threads", headers=keyed(coach_headers), json={"eventId": event_id})
    assert group.status_code == 201, group.text[:200]
    thread_id = group.json()["threadId"]
    sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=keyed(coach_headers), json={"body": "See you Monday!"})
    assert sent.status_code == 201, sent.text[:200]

    mine = (await api.get("/v1/threads", headers=maya_headers)).json()["items"]
    assert [t["id"] for t in mine if t["id"] == thread_id] == [thread_id]
    seen = (await api.get(f"/v1/threads/{thread_id}/messages", headers=maya_headers)).json()["messages"]
    assert [m["body"] for m in seen] == ["See you Monday!"]

    family = await api.post("/v1/threads", headers=keyed(coach_headers), json={"registrationId": reg_id})
    assert family.status_code == 201, family.text[:200]
    direct = await api.post("/v1/threads", headers=keyed(maya_headers), json={"providerId": coach["id"]})
    assert direct.json()["threadId"] == family.json()["threadId"]
