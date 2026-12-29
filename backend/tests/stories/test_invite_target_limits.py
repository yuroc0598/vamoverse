import httpx

from app.core import db
from tests import world
from tests.stories import people


async def _targets(api: httpx.AsyncClient, thead: dict, player_id: str) -> dict:
    answer = await api.get(f"/v1/coach/clients/{player_id}/invite-targets", headers=thead, timeout=120.0)
    assert answer.status_code == 200, answer.text[:300]
    return answer.json()


async def test_mixed_doubles_counts_same_gender(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    maya, _ = await people.player("Maya Chen")
    await people.make_client(api, teacher, maya)
    zoe, _ = await people.player("Zoe Park")
    sam, _ = await people.player("Sam Park")
    await database.query("UPDATE players SET gender = 'female' WHERE user_id = ANY($1)", [[maya["userId"], zoe["userId"], sam["userId"]]])
    lesson = await world.lesson(
        teacher, kind="group", title="Mixed Night", capacity=4, startDate=world.in_days(3), startTime="19:00", discipline="mixed_doubles"
    )
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [lesson["offering"]["id"]])
    await people.book(api, zoe, session["id"], method="cash")
    await people.book(api, sam, session["id"], method="cash")
    [maya_id] = await database.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]])
    result = await _targets(api, thead, maya_id["id"])
    assert result["groups"] == []


async def test_juniors_camp_not_offered_to_adults(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    maya, _ = await people.player("Maya Chen")
    await people.make_client(api, teacher, maya)
    camp = await people.make_camp(api, thead, [], options=[{"label": "Whole camp", "priceCents": 0}], audience="juniors", capacity=10, title="Kids Camp")
    assert camp["event_id"].startswith("evt_")
    [maya_id] = await database.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]])
    result = await _targets(api, thead, maya_id["id"])
    assert [e["title"] for e in result["events"]] == []


async def test_group_list_stops_at_twenty(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    maya, _ = await people.player("Maya Chen")
    await people.make_client(api, teacher, maya)
    for i in range(21):
        await world.lesson(teacher, kind="group", title=f"Clinic {i}", capacity=4, startDate=world.in_days(3 + i), startTime="18:00")
    [maya_id] = await database.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]])
    result = await _targets(api, thead, maya_id["id"])
    assert len(result["groups"]) == 20
