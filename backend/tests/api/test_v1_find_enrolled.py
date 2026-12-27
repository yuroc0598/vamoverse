import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def test_find_sessions_name_the_searchers_enrolled_children(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    noah = await world.junior(parent, "Noah Kim", 2015)
    await world.junior(parent, "Leo Kim", 2016)
    await api.patch(f"/v1/players/{noah['id']}", headers=phone, json={"tier": "beginner"})
    lesson = await world.lesson(teacher, title="Noah Development", audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled'", [lesson["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[noah["id"]], method="cash")
    found = (await api.get("/v1/search", headers=phone, params={"q": "Noah Development"})).json()
    [card] = [card for card in found["sessions"] if card["sessionId"] == session["id"]]
    assert {"playerId": noah["id"], "name": "Noah Kim"} in card["enrolled"]
    assert all(row["playerId"] != noah["id"] or row["name"] == "Noah Kim" for row in card["enrolled"])
    assert "Leo Kim" not in [row["name"] for row in card["enrolled"]]
