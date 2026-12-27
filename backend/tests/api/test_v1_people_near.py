import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def test_near_fremont_lists_mission_hills(api: httpx.AsyncClient) -> None:
    maria = await world.player("Maria Rivera")
    await db.db.query("UPDATE users SET city = 'Mission Hills' WHERE id = $1", [maria["userId"]])
    maya = await world.player("Maya Chen")
    await db.db.query("UPDATE users SET city = 'Fremont' WHERE id = $1", [maya["userId"]])
    found = await api.post("/v1/people/search", headers=await on_the_phone(maya), json={"query": "", "nearMiles": 20})
    assert found.status_code == 200, found.text[:200]
    body = found.json()
    assert body["nearApplied"] is True
    assert maria["userId"] in [r["userId"] for r in body["results"]]
