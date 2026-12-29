import httpx

from app.core import db as _db
from tests import world
from tests.stories import people


async def _clinic(api: httpx.AsyncClient, capacity: int) -> tuple[dict, dict, dict]:
    teacher, coach = await people.coach("Floor Coach")
    made = await world.lesson(teacher, title="Floor Clinic", capacity=capacity, audience="all", methods=[])
    return teacher, coach, made


async def test_lowering_capacity_below_booked_is_refused_and_kept(api: httpx.AsyncClient) -> None:
    _, coach, made = await _clinic(api, 4)
    ids = await people.session_ids(made["offering"]["id"])
    for name in ("Floor Fan A", "Floor Fan B", "Floor Fan C"):
        await people.book(api, await world.player(name), ids[0])
    denied = await api.patch(f"/v1/coach/offerings/{made['offering']['id']}", headers=coach, json={"capacity": 2})
    assert denied.status_code == 409, denied.text[:300]
    assert denied.json()["error"]["details"]["reason"] == "capacity_below_booked"
    assert "3 players are booked on" in denied.json()["error"]["message"]
    assert "the limit can’t go below 3." in denied.json()["error"]["message"]
    [row] = await _db.db.query("SELECT capacity FROM offerings WHERE id = $1", [made["offering"]["id"]])
    assert row["capacity"] == 4


async def test_lowering_capacity_to_booked_count_or_empty_is_allowed(api: httpx.AsyncClient) -> None:
    _, coach, made = await _clinic(api, 4)
    ids = await people.session_ids(made["offering"]["id"])
    await people.book(api, await world.player("Floor Solo"), ids[0])
    lowered = await api.patch(f"/v1/coach/offerings/{made['offering']['id']}", headers=coach, json={"capacity": 1})
    assert lowered.status_code == 200, lowered.text[:300]
    assert lowered.json()["offering"]["capacity"] == 1
    _, bare_coach, bare = await _clinic(api, 4)
    emptied = await api.patch(f"/v1/coach/offerings/{bare['offering']['id']}", headers=bare_coach, json={"capacity": 1})
    assert emptied.json()["offering"]["capacity"] == 1
