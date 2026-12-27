from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> dict[str, str]:
    coach_actor = await world.coach(name)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach_actor["providerId"]])
    return await on_the_phone(coach_actor)


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _schedule(start: int, end: int) -> dict[str, object]:
    return {"startDate": _in(start), "endDate": _in(end), "startTime": "09:00", "endTime": "12:00"}


async def test_43_title_only_draft_camp_then_publish(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    created = await api.post("/v1/host/events", headers=keyed(coach), json={"kind": "camp", "title": "Winter Junior Camp"})
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert created.json()["event"]["status"] == "draft"
    assert created.json()["event"]["capacity"] is None
    assert created.json()["days"] == [] and created.json()["options"] == []

    blocked = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert blocked.status_code == 400, blocked.text[:300]
    assert blocked.json()["error"]["details"]["reason"] == "incomplete"
    assert blocked.json()["error"]["details"]["missing"] == ["days", "place", "spots"]
    assert "Pick the first and last day." in blocked.json()["error"]["message"]

    filled = await api.patch(
        f"/v1/host/events/{event_id}",
        headers=keyed(coach),
        json={
            "schedule": _schedule(9, 12),
            "capacity": 20,
            "locationName": "Central Park Courts",
            "methods": ["cash"],
            "pricing": {"mode": "full", "priceCents": 15000},
        },
    )
    assert filled.is_success, filled.text[:300]
    reopened = await api.get(f"/v1/host/events/{event_id}", headers=coach)
    assert reopened.is_success, reopened.text[:200]
    assert (reopened.json()["event"]["capacity"], len(reopened.json()["days"]), reopened.json()["event"]["locationName"]) == (20, 4, "Central Park Courts")
    assert reopened.json()["options"][0]["priceCents"] == 15000
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:300]
    assert published.json()["event"]["status"] == "published"


async def test_228_free_draft_needs_no_price(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    created = await api.post("/v1/host/events", headers=keyed(coach), json={"kind": "camp", "title": "Free Clinic"})
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    filled = await api.patch(
        f"/v1/host/events/{event_id}",
        headers=keyed(coach),
        json={"schedule": _schedule(9, 10), "capacity": 12, "locationName": "School Gym"},
    )
    assert filled.is_success, filled.text[:300]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:300]


async def test_draft_tournament_needs_days_only(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    created = await api.post("/v1/host/events", headers=keyed(coach), json={"kind": "match", "title": "Spring Open"})
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    blocked = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert blocked.json()["error"]["details"]["missing"] == ["days"]
    filled = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach), json={"schedule": _schedule(9, 10)})
    assert filled.is_success, filled.text[:300]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:300]


async def test_schedule_change_locks_once_signed_up(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "locationName": "Central Park Courts",
            "schedule": _schedule(9, 12),
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": [],
            "options": [{"label": "Whole camp", "priceCents": 0}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    option_id = created.json()["options"][0]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:300]
    parent = await world.player("Pat Parent")
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(await on_the_phone(parent)),
        json={"optionId": option_id, "playerId": mine["id"], "photoConsent": True},
    )
    assert made.status_code == 201, made.text[:300]
    moved = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach), json={"schedule": _schedule(16, 19)})
    assert moved.status_code == 409, moved.text[:300]
    assert moved.json()["error"]["details"]["reason"] == "schedule_locked"


async def test_per_day_price_follows_the_days(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={"kind": "camp", "title": "Winter Junior Camp", "methods": ["cash"], "pricing": {"mode": "per_day", "pricePerDayCents": 8500}},
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert created.json()["options"] == []
    filled = await api.patch(
        f"/v1/host/events/{event_id}",
        headers=keyed(coach),
        json={"schedule": _schedule(9, 11), "capacity": 20, "locationName": "Central Park Courts"},
    )
    assert filled.is_success, filled.text[:300]
    assert filled.json()["options"][0]["priceCents"] == 25500
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:300]


async def test_228_zero_price_with_methods_saves_as_no_price_yet(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={"kind": "camp", "title": "Priceless Camp", "methods": ["card"], "options": [{"label": "Whole camp", "priceCents": 0}]},
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert created.json()["event"]["status"] == "draft"
    assert created.json()["missing"] == ["days", "place", "spots", "price"]
    blocked = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert blocked.status_code == 400, blocked.text[:300]
    assert blocked.json()["error"]["details"]["missing"] == ["days", "place", "spots", "price"]
    assert "Set the price." in blocked.json()["error"]["message"]
    cheap = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={"kind": "camp", "title": "Cheap Camp", "methods": ["cash"], "options": [{"label": "Whole camp", "priceCents": 50}]},
    )
    assert cheap.status_code == 400, cheap.text[:300]
    assert cheap.json()["error"]["details"]["reason"] == "price_invalid"


async def test_228_draft_visible_only_to_hosts(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    created = await api.post("/v1/host/events", headers=keyed(coach), json={"kind": "camp", "title": "Secret Camp"})
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert created.json()["missing"] == ["days", "place", "spots"]
    reopened = await api.get(f"/v1/host/events/{event_id}", headers=coach)
    assert reopened.is_success, reopened.text[:200]
    assert (reopened.json()["event"]["title"], reopened.json()["event"]["status"]) == ("Secret Camp", "draft")
    assert reopened.json()["missing"] == ["days", "place", "spots"]
    stranger = await _coach(api, "Stranger Coach")
    assert (await api.get(f"/v1/host/events/{event_id}", headers=stranger)).status_code == 404
    assert (await api.get(f"/v1/events/{event_id}", headers=stranger)).status_code == 404
    listed = (await api.get("/v1/events", headers=stranger)).json()
    assert all(e["id"] != event_id for e in listed["items"])
    [threads] = await db.db.query("SELECT count(*)::int AS n FROM conversations WHERE event_id = $1", [event_id])
    assert threads["n"] == 0
    friend_actor = await world.coach("Casey Lee")
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(coach), json={"userId": friend_actor["userId"]})
    assert invited.status_code == 201, invited.text[:300]
    from tests.api.people import on_the_phone as _phone

    friend = await _phone(friend_actor)
    page = await api.get(f"/v1/host/events/{event_id}", headers=friend)
    assert (page.status_code, page.json()["myRole"], page.json().get("missing")) == (200, "invited", None)
    answered = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(friend), json={"accept": True})
    assert answered.status_code == 204, answered.text[:200]
    assert (await api.get(f"/v1/host/events/{event_id}", headers=friend)).is_success


async def test_228_publish_counts_once(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    created = await api.post("/v1/host/events", headers=keyed(coach), json={"kind": "camp", "title": "Once Camp"})
    event_id = created.json()["event"]["id"]
    blocked = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert blocked.status_code == 400, blocked.text[:300]
    filled = await api.patch(
        f"/v1/host/events/{event_id}",
        headers=keyed(coach),
        json={
            "schedule": _schedule(9, 12),
            "capacity": 20,
            "locationName": "Central Park Courts",
            "methods": ["cash"],
            "pricing": {"mode": "full", "priceCents": 15000},
        },
    )
    assert filled.is_success, filled.text[:300]
    assert len(filled.json()["days"]) == 4
    moved = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach), json={"schedule": _schedule(10, 12)})
    assert moved.is_success, moved.text[:300]
    assert len(moved.json()["days"]) == 3
    first = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    second = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert first.is_success and second.is_success, (first.text[:200], second.text[:200])
    assert first.json()["event"]["status"] == "published" == second.json()["event"]["status"]
    [threads] = await db.db.query("SELECT count(*)::int AS n FROM conversations WHERE event_id = $1", [event_id])
    assert threads["n"] == 1


async def test_228_january_schedule_keeps_its_first_day(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    today = date.today()
    year = today.year if (today.month, today.day) < (1, 25) else today.year + 1
    start, end = f"{year}-01-25", f"{year}-01-27"
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "title": "January Camp",
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
        },
    )
    assert created.status_code == 201, created.text[:300]
    assert [day["date"] for day in created.json()["days"]] == [start, f"{year}-01-26", end]
