import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import book, coach, player
from tests.stories.test_find_search import invite_code


async def clients_of(api: httpx.AsyncClient, headers: dict, **params) -> list:
    listed = await api.get("/v1/coach/clients", headers=headers, params=params)
    assert listed.status_code == 200, listed.text[:200]
    return listed.json()["items"]


async def test_students_counts_only_booked_or_joined(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    group = await world.lesson(teacher, capacity=4)
    [session_id] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    session_id = session_id["id"]
    maya, _ = await player("Maya Chen")
    dana, dana_headers = await player("Dana Cruz")
    jo, jo_headers = await player("Jo Join")
    await book(api, maya, session_id)
    made = await book(api, dana, session_id)
    cancelled = await api.post(f"/v1/bookings/{made['booking']['id']}/cancel", headers=keyed(dana_headers), json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:300]
    archived = await api.patch(f"/v1/coach/clients/{dana['playerId']}", headers=teacher_headers, json={"status": "archived"})
    assert archived.status_code == 204, archived.text[:200]
    joined = await api.post("/v1/me/coaches", headers=keyed(jo_headers), json={"code": await invite_code(api, teacher_headers)})
    assert joined.status_code == 201, joined.text[:300]
    private = await world.lesson(
        teacher,
        kind="private",
        title="Private",
        capacity=1,
        priceCents=0,
        methods=[],
        startDate=world.in_days(6),
        startTime="10:00",
        forPlayerId=jo["playerId"],
    )
    assert private["offering"]["id"] is not None
    assert await db.db.query("SELECT status FROM bookings WHERE player_id = $1", [jo["playerId"]]) == [{"status": "invited"}]
    page = await api.get("/v1/me", headers=teacher_headers)
    [coaching] = [g for g in page.json()["groups"] if g["key"] == "coaching"]
    [students] = [r for r in coaching["rows"] if r["key"] == "students"]
    assert students["title"] == "Students · 2"
    assert [c["playerName"] for c in await clients_of(api, teacher_headers, booked=True, includeArchived=True)] == ["Dana Cruz", "Maya Chen"]
    assert [c["playerName"] for c in await clients_of(api, teacher_headers, booked=True)] == ["Maya Chen"]
    assert [c["playerName"] for c in await clients_of(api, teacher_headers)] == ["Jo Join", "Maya Chen"]
    assert made["booking"]["id"] is not None


async def test_lessons_lists_types_current_then_past(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    both = await api.patch("/v1/coach/settings", headers=keyed(teacher_headers), json={"offersHitting": True})
    assert both.status_code == 200, both.text[:200]
    weekday = world.api_weekday(world.in_days(2))
    weekly = await world.lesson(teacher, title="Weekly clinic", repeatWeekdays=[weekday], endDate=world.in_days(60))
    private = await world.lesson(teacher, kind="private", title="Private", capacity=1, startDate=world.in_days(3))
    done = await world.lesson(teacher, title="Old clinic")
    await db.db.query(
        "UPDATE sessions SET starts_at = now() - interval '3 days', ends_at = now() - interval '3 days' + interval '1 hour' WHERE offering_id = $1",
        [done["offering"]["id"]],
    )
    stopped = await world.lesson(teacher, title="Stopped", startDate=world.in_days(4))
    archived = await api.post(f"/v1/coach/offerings/{stopped['offering']['id']}/stop", headers=keyed(teacher_headers), json={})
    assert archived.status_code in (200, 201), archived.text[:300]
    hit = await world.lesson(teacher, kind="hitting", title="Hit", capacity=1)
    summer_id = await _camp(api, teacher_headers, "Summer Camp", 14, publish=False)
    called_id = await _camp(api, teacher_headers, "Called off", 20, publish=True)
    cancelled = await api.post(f"/v1/host/events/{called_id}/cancel", headers=keyed(teacher_headers), json={"reasonKey": "weather"})
    assert cancelled.status_code in (200, 201), cancelled.text[:300]
    lessons = await api.get("/v1/coach/offerings", headers=teacher_headers, params={"kind": "lessons"})
    assert lessons.status_code == 200, lessons.text[:300]
    assert [o["id"] for o in lessons.json()["current"]] == [weekly["offering"]["id"], private["offering"]["id"], summer_id]
    assert [o["id"] for o in lessons.json()["past"]] == [called_id, stopped["offering"]["id"], done["offering"]["id"]]
    [private_card] = [o for o in lessons.json()["current"] if o["id"] == private["offering"]["id"]]
    assert private_card["type"] == "offering" and private_card["kindLabel"] == "Lesson" and isinstance(private_card["summary"], str)
    [summer_card] = [o for o in lessons.json()["current"] if o["id"] == summer_id]
    assert summer_card["type"] == "event" and summer_card["kind"] == "camp" and summer_card["kindLabel"] == "Camp"
    assert summer_card["title"] == "Summer Camp" and summer_card["priceText"] == "$300" and summer_card["statusLabel"] == "Draft"
    assert summer_card["cancelText"].startswith("Free to cancel until ")
    assert "$300" in summer_card["summary"]
    assert lessons.json()["past"][0]["type"] == "event" and lessons.json()["past"][0]["statusLabel"] == "Cancelled"
    hitting = await api.get("/v1/coach/offerings", headers=teacher_headers, params={"kind": "hitting"})
    assert [(o["id"], o["type"]) for o in hitting.json()["current"]] == [(hit["offering"]["id"], "offering")]
    assert hitting.json()["past"] == []
    page = await api.get("/v1/me", headers=teacher_headers)
    [coaching] = [g for g in page.json()["groups"] if g["key"] == "coaching"]
    assert [(r["key"], r["title"], r["path"]) for r in coaching["rows"][:2]] == [
        ("sessions", "Sessions", "/sessions"),
        ("students", "Students · 0", "/students"),
    ]
    assert "bio" not in [r["key"] for r in coaching["rows"]]


async def _camp(api: httpx.AsyncClient, coach_headers: dict, title: str, start_in: int, publish: bool, options: list | None = None) -> str:
    start = world.in_days(start_in)
    end = world.in_days(start_in + 2)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": title,
            "audience": "adults",
            "methods": ["cash"],
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "options": options or [{"label": "Whole camp", "priceCents": 30000}],
            "waiverBody": "Risks.",
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    if publish:
        published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
        assert published.status_code in (200, 201), published.text[:300]
    return event_id
