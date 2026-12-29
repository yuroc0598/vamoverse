import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def test_calendar_in_another_zone_names_the_lesson_zone(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET timezone = 'America/Los_Angeles', safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Zone")
    lesson = await world.lesson(coach, kind="group", title="Clinic", capacity=4, audience="all", startDate=world.in_days(2), startTime="09:00")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [maya["userId"]])
    done = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": session["id"], "method": "cash"})
    assert done.status_code == 201, done.text[:200]
    start, end = world.in_days(1), world.in_days(5)
    home = await api.get("/v1/calendar", headers=await on_the_phone(maya), params={"from": start, "to": end, "timezone": "America/Los_Angeles"})
    assert home.status_code == 200, home.text[:200]
    assert home.json()["items"] != []
    assert all(item["zoneNote"] is None for item in home.json()["items"])
    away = await api.get("/v1/calendar", headers=await on_the_phone(maya), params={"from": start, "to": end, "timezone": "America/New_York"})
    assert away.status_code == 200, away.text[:200]
    [item] = away.json()["items"]
    assert item["zoneNote"] == "9–10 AM Pacific Time"
    assert item["timezone"] == "America/Los_Angeles"
