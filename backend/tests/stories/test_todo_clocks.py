import datetime

import httpx

from app.core import clock
from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def _coach(api: httpx.AsyncClient) -> tuple[dict, dict]:
    teacher, headers = await help.coach()
    await help.pay_methods(api, headers)
    return teacher, headers


async def test_attendance_cards_honor_fixture_now(api: httpx.AsyncClient, monkeypatch) -> None:
    teacher, _headers = await _coach(api)
    ended = await help.series(teacher, title="Ended Clinic", capacity=4, priceCents=3000, methods=["cash"], startDate=world.in_days(2))
    future = await help.series(teacher, title="Future Clinic", capacity=4, priceCents=3000, methods=["cash"], startDate=world.in_days(5))
    maya, _ = await help.player("Maya Chen")
    for session in (ended, future):
        await help.book(api, maya, session, method="cash")
    [row] = await _db.db.query("SELECT ends_at FROM sessions WHERE id = $1", [ended])
    monkeypatch.setattr(clock, "fixture_business_now", lambda: row["ends_at"] + datetime.timedelta(minutes=1))
    seen = await api.get("/v1/todo", headers=await on_the_phone(teacher))
    assert seen.status_code == 200, seen.text[:200]
    ids = sorted(c["id"] for c in seen.json()["cards"] if c["kind"] == "attendance")
    assert ids == [f"attendance:{ended}"]


async def test_hosted_camp_moves_past_after_it_ends(api: httpx.AsyncClient, monkeypatch) -> None:
    _teacher, headers = await _coach(api)
    start = world.in_days(10)
    end = world.in_days(12)
    created = await api.post(
        "/v1/host/events",
        headers=headers,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Camp",
            "audience": "adults",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["cash"],
            "options": [{"label": "All days", "priceCents": 30000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=headers, json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    monkeypatch.setattr(clock, "fixture_business_now", lambda: datetime.datetime.fromisoformat(f"{start}T00:00:00+00:00"))
    upcoming = await api.get("/v1/host/events", headers=headers, params={"scope": "upcoming"})
    assert upcoming.status_code == 200, upcoming.text[:200]
    assert event_id in [e["id"] for e in upcoming.json()["items"]]
    past = await api.get("/v1/host/events", headers=headers, params={"scope": "past"})
    assert past.status_code == 200, past.text[:200]
    assert event_id not in [e["id"] for e in past.json()["items"]]
    [last] = await _db.db.query("SELECT max(ends_at) AS end FROM event_days WHERE event_id = $1 AND status = 'scheduled'", [event_id])
    monkeypatch.setattr(clock, "fixture_business_now", lambda: last["end"])
    upcoming = await api.get("/v1/host/events", headers=headers, params={"scope": "upcoming"})
    assert upcoming.status_code == 200, upcoming.text[:200]
    assert event_id not in [e["id"] for e in upcoming.json()["items"]]
    past = await api.get("/v1/host/events", headers=headers, params={"scope": "past"})
    assert past.status_code == 200, past.text[:200]
    assert event_id in [e["id"] for e in past.json()["items"]]


async def test_event_attendance_photo_consent(api: httpx.AsyncClient) -> None:
    teacher, headers = await _coach(api)
    start = world.in_days(10)
    created = await api.post(
        "/v1/host/events",
        headers=headers,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Camp",
            "audience": "adults",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": [],
            "options": [{"label": "All days", "priceCents": 0}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=headers, json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    view = await api.get(f"/v1/host/events/{event_id}", headers=headers)
    assert view.status_code == 200, view.text[:200]
    option = view.json()["options"][0]["id"]
    day = view.json()["days"][0]["id"]

    seed_sessions: list = []

    async def join(name: str, consent: bool) -> dict:
        person, _ = await help.player(name)
        [mine] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
        if not seed_sessions:
            await help.make_client(api, teacher, person)
            [seed_booking] = await _db.db.query(
                "SELECT session_id AS id FROM bookings WHERE booked_by_user_id = $1 ORDER BY created_at DESC LIMIT 1", [person["userId"]]
            )
            seed_sessions.append(seed_booking["id"])
        else:
            await help.book(api, person, seed_sessions[0], method="cash")
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers=await on_the_phone(person),
            json={
                "optionId": option,
                "playerId": mine["id"],
                "entries": [{"playerId": mine["id"], "optionId": option}],
                "photoConsent": consent,
                "method": "cash",
            },
        )
        assert signed.status_code == 201, signed.text[:300]
        return person

    maya = await join("Maya Chen", True)
    nina = await join("Nina Patel", False)
    await _db.db.query("UPDATE users SET avatar_url = '/api/photos/pho_maya' WHERE id = $1", [maya["userId"]])
    await _db.db.query("UPDATE users SET avatar_url = '/api/photos/pho_nina' WHERE id = $1", [nina["userId"]])
    sheet = await api.get(f"/v1/host/events/{event_id}/days/{day}/attendance", headers=headers)
    assert sheet.status_code == 200, sheet.text[:200]
    by_name = {r["playerName"]: r for r in sheet.json()["rows"]}
    assert by_name["Maya Chen"]["photoUrl"] == "/api/photos/pho_maya"
    assert by_name["Nina Patel"]["photoUrl"] is None
    assert by_name["Nina Patel"]["noPhotos"] is True


async def test_event_attendance_junior_avatar(api: httpx.AsyncClient) -> None:
    teacher, headers = await _coach(api)
    start = world.in_days(10)
    created = await api.post(
        "/v1/host/events",
        headers=headers,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Camp",
            "audience": "juniors",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": [],
            "options": [{"label": "All days", "priceCents": 0}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=headers, json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    view = await api.get(f"/v1/host/events/{event_id}", headers=headers)
    assert view.status_code == 200, view.text[:200]
    option = view.json()["options"][0]["id"]
    day = view.json()["days"][0]["id"]
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=await on_the_phone(dave),
        json={"optionId": option, "playerId": leo["id"], "entries": [{"playerId": leo["id"], "optionId": option}], "photoConsent": True, "method": "cash"},
    )
    assert signed.status_code == 201, signed.text[:300]
    await _db.db.query("UPDATE players SET avatar_url = '/api/photos/pho_leo' WHERE id = $1", [leo["id"]])
    sheet = await api.get(f"/v1/host/events/{event_id}/days/{day}/attendance", headers=headers)
    assert sheet.status_code == 200, sheet.text[:200]
    row = next(r for r in sheet.json()["rows"] if r["playerName"] == "Leo Kim")
    assert row["junior"] is True
    assert row["photoUrl"] == "/api/photos/pho_leo"
