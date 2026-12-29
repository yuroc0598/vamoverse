import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import book, coach, player


async def add_kid(api: httpx.AsyncClient, headers: dict, name: str) -> dict:
    kid = await api.post(
        "/v1/players",
        headers=keyed(headers),
        json={"displayName": name, "birthDate": "2014-03-03", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert kid.status_code == 201, kid.text[:300]
    return kid.json()


async def test_coach_invite_for_kid_not_upcoming_declined_quietly(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    _, dave_headers = await player("Dave Kim")
    leo = await add_kid(api, dave_headers, "Leo Kim")
    asked = await api.post("/v1/connection-requests", headers=keyed(dave_headers), json={"userId": teacher["userId"]})
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=keyed(teacher_headers))
    assert accepted.status_code == 201, accepted.text[:300]
    weekday = world.api_weekday(world.in_days(3))
    private = await world.lesson(
        teacher,
        kind="private",
        title="Tuesdays",
        capacity=1,
        priceCents=0,
        methods=[],
        startDate=world.in_days(3),
        startTime="16:00",
        repeatWeekdays=[weekday],
        endDate=world.in_days(3 + 28),
        forPlayerId=leo["id"],
    )
    assert private["offering"]["id"] is not None
    [count] = await db.db.query("SELECT count(*)::int AS n FROM bookings WHERE player_id = $1 AND status = 'invited'", [leo["id"]])
    assert count["n"] == 5
    [row] = [p for p in (await api.get("/v1/players", headers=dave_headers)).json()["items"] if p["id"] == leo["id"]]
    assert row["upcomingCount"] == 0 and row["settling"] is False
    await db.db.query("DELETE FROM notifications")
    removed = await api.delete(f"/v1/players/{leo['id']}", headers=keyed(dave_headers))
    assert removed.status_code == 204, removed.text[:200]
    assert await db.db.query("SELECT DISTINCT status FROM bookings WHERE player_id = $1", [leo["id"]]) == [{"status": "declined"}]
    assert await db.db.query("SELECT kind FROM notifications WHERE user_id = $1", [teacher["userId"]]) == []


async def test_public_page_marks_booked_invited_waitlisted(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await coach("Alex Rivera")
    semi = await world.lesson(teacher, kind="semi_private", title="Semi", capacity=2, startDate=world.in_days(4))
    clinic = await world.lesson(teacher, title="Clinic", capacity=1, startDate=world.in_days(5))
    open_group = await world.lesson(teacher, title="Open", capacity=4, startDate=world.in_days(6))
    maya, maya_headers = await player("Maya Chen")
    sarah, _ = await player("Sarah Patel")
    dana, dana_headers = await player("Dana Cruz")
    [semi_id] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [semi["offering"]["id"]])
    [clinic_id] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [clinic["offering"]["id"]])
    [open_id] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [open_group["offering"]["id"]])
    await book(api, maya, semi_id["id"])
    await book(api, sarah, semi_id["id"])
    await book(api, dana, clinic_id["id"])
    await book(api, maya, clinic_id["id"])
    [slug] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])

    async def mine(headers: dict | None) -> dict:
        page = await api.get(f"/v1/coaches/{slug['slug']}/schedule", headers=headers)
        assert page.status_code == 200, page.text[:300]
        return {s["id"]: s.get("mine", "none") for s in page.json()["sessions"]}

    assert await mine(maya_headers) == {semi_id["id"]: "booked", clinic_id["id"]: "waitlisted", open_id["id"]: None}
    assert await mine(dana_headers) == {semi_id["id"]: None, clinic_id["id"]: "booked", open_id["id"]: None}
    assert await mine(None) == {semi_id["id"]: "none", clinic_id["id"]: "none", open_id["id"]: "none"}
