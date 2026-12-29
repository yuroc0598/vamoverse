import re

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_player, signup
from tests.stories.people import card_coach


async def _connect(api: httpx.AsyncClient, coach_headers: dict[str, str], parent_headers: dict[str, str]) -> None:

    page = (await api.get("/v1/coach/invite-page", headers=coach_headers)).json()["inviteUrl"]
    code = re.search(r"invite=([0-9a-f]+)", page).group(1)
    players = (await api.get("/v1/players", headers=parent_headers)).json()["items"]
    mine = next(p for p in players if p["guardianUserId"] is None)
    joined = await api.post("/v1/me/coaches", headers=keyed(parent_headers), json={"code": code, "playerId": mine["id"]})
    assert joined.is_success, joined.text[:200]


async def test_invited_rows_show_price_and_stay_off_taken(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    [coach] = await database.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["id"]])
    start = world.in_days(14)
    end = world.in_days(18)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Invite Camp",
            "audience": "all",
            "capacity": 4,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["cash"],
            "options": [{"label": "Whole week", "priceCents": 27000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"][0]["id"]

    parent_headers = await onboard_player(api, await signup(api, fresh_phone(), "Pat Kim"), "Pat Kim")
    kid = (
        await api.post(
            "/v1/players",
            headers=keyed(parent_headers),
            json={"displayName": "Leo Kim", "birthYear": int(world.today()[:4]) - 10, "gender": "male", "guardianConsent": True},
        )
    ).json()["id"]
    await _connect(api, coach_headers, parent_headers)
    invite = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(coach_headers), json={"playerId": kid})
    assert invite.is_success, invite.text[:200]
    reg_id = invite.json()["registrationId"]

    rows = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach_headers)).json()["items"]
    [row] = [r for r in rows if r["registrationId"] == reg_id]
    assert (row["status"], row["priceCents"], row["playerName"]) == ("invited", 27000, "Leo Kim")
    assert [r for r in rows if r["status"] not in ("invited", "waitlisted")] == []


async def test_remind_flips_with_payment(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    [coach] = await database.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["id"]])
    start = world.in_days(14)
    end = world.in_days(18)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Remind Camp",
            "audience": "all",
            "capacity": 4,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "Whole week", "priceCents": 27000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"][0]["id"]

    parent_headers = await onboard_player(api, await signup(api, fresh_phone(), "Pat Kim"), "Pat Kim")
    kid = (
        await api.post(
            "/v1/players",
            headers=keyed(parent_headers),
            json={"displayName": "Mia Patel", "birthYear": int(world.today()[:4]) - 10, "gender": "female", "guardianConsent": True},
        )
    ).json()["id"]
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent_headers),
        json={"optionId": option_id, "playerId": kid, "photoConsent": True, "method": "venmo"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    reg_id = placed.json()["registration"]["id"]

    reminded = await api.post(f"/v1/host/registrations/{reg_id}/remind", headers=keyed(coach_headers), json={})
    assert reminded.is_success and reminded.json()["remindedAt"], reminded.text[:200]
    marked = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(coach_headers), json={"method": "venmo"})
    assert marked.is_success, marked.text[:200]
    refused = await api.post(f"/v1/host/registrations/{reg_id}/remind", headers=keyed(coach_headers), json={})
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (409, "nothing_owed")
    rows = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach_headers)).json()["items"]
    assert [r["paymentStatus"] for r in rows if r["registrationId"] == reg_id] == ["paid_external"]
