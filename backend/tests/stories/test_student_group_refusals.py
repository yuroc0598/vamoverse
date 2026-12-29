import httpx

from app.core import db
from tests.stories import people


async def _group(api: httpx.AsyncClient, thead: dict, player_id: str) -> dict:
    made = await api.post("/v1/coach/groups", headers=thead, json={"name": "Crew", "playerIds": [player_id]}, timeout=120.0)
    assert made.status_code == 201, made.text[:300]
    return made.json()


async def test_create_group_refuses_non_students(api: httpx.AsyncClient, database: db.Db) -> None:
    _, thead = await people.coach()
    stranger, _ = await people.player("Stranger Chen")
    [player_id] = await database.query("SELECT id FROM players WHERE user_id = $1", [stranger["userId"]])
    refused = await api.post("/v1/coach/groups", headers=thead, json={"name": "Crew", "playerIds": [player_id["id"]]}, timeout=120.0)
    assert refused.status_code == 404, refused.text[:300]
    assert refused.json()["error"]["message"] == "Student not found."


async def test_group_writes_refuse_unknown_groups(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    person, _ = await people.player("Maya Chen")
    await people.make_client(api, teacher, person)
    [player_id] = await database.query("SELECT id FROM players WHERE user_id = $1", [person["userId"]])
    group_id = (await _group(api, thead, player_id["id"]))["groupId"]
    for answer in [
        await api.patch("/v1/coach/groups/grp_missing", headers=thead, json={"name": "X"}, timeout=120.0),
        await api.delete("/v1/coach/groups/grp_missing", headers=thead, timeout=120.0),
        await api.post("/v1/coach/groups/grp_missing/members", headers=thead, json={"playerIds": [player_id["id"]]}, timeout=120.0),
        await api.post("/v1/coach/groups/grp_missing/members/remove", headers=thead, json={"playerIds": [player_id["id"]]}, timeout=120.0),
    ]:
        assert answer.status_code == 404, answer.text[:300]
        assert answer.json()["error"]["message"] == "Group not found."
    assert group_id.startswith("grp_")
