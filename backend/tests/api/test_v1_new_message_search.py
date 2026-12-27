import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

THREADS = "/v1/threads"


async def test_new_message_search_finds_adults_not_self_or_children(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Search")
    await world.coach("Alex Search")
    await world.junior(maya, "Maya Junior", 2018)
    mine = await on_the_phone(maya)
    found = await api.post(f"{THREADS}/search", headers=mine, json={"q": "Search"})
    assert found.status_code == 200, found.text[:200]
    names = [person["name"] for person in found.json()["people"]]
    assert "Alex Search" in names
    assert "Maya Search" not in names
    assert not any("Junior" in name for name in names)


async def test_new_message_search_needs_no_connection(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Search")
    leo = await world.player("Leo Search")
    mine = await on_the_phone(maya)
    found = await api.post(f"{THREADS}/search", headers=mine, json={"q": "Leo Search"})
    assert found.status_code == 200, found.text[:200]
    assert [person["username"] for person in found.json()["people"]] == [leo["username"]]


async def test_new_message_search_hides_blocked(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Search")
    leo = await world.player("Leo Search")
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [maya["userId"], leo["userId"]])
    mine = await on_the_phone(maya)
    found = await api.post(f"{THREADS}/search", headers=mine, json={"q": "Leo Search"})
    assert found.status_code == 200, found.text[:200]
    assert [person["username"] for person in found.json()["people"]] == []
