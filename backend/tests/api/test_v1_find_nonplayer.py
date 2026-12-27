import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _dave_nonplayer() -> dict:
    dave = await world.player("Dave Kim")
    await db.db.query("UPDATE users SET plays_tennis = false, city = 'Canaryville' WHERE id = $1", [dave["userId"]])
    await world.junior(dave, "Noah Kim", 2016)
    return dave


async def test_find_by_name_shows_nonplaying_adult(api: httpx.AsyncClient) -> None:
    dave = await _dave_nonplayer()
    maya = await on_the_phone(await world.player("Maya Chen"))
    found = await api.post("/v1/people/search", headers=maya, json={"query": "Dave Kim"})
    assert found.status_code == 200, found.text[:200]
    [row] = [r for r in found.json()["results"] if r["name"] == "Dave Kim"]
    assert row["city"] == "Canaryville"
    assert "parent" not in (row.get("roleLabel") or "").lower()
    assert row["userId"] == dave["userId"]


async def test_find_by_username_shows_nonplaying_adult(api: httpx.AsyncClient) -> None:
    dave = await _dave_nonplayer()
    assert dave["username"]
    maya = await on_the_phone(await world.player("Maya Chen"))
    found = await api.post("/v1/people/search", headers=maya, json={"query": f"@{dave['username']}"})
    assert found.status_code == 200, found.text[:200]
    assert dave["userId"] in [r["userId"] for r in found.json()["results"]]


async def test_find_by_phone_and_email_show_nonplaying_adult(api: httpx.AsyncClient) -> None:
    dave = await _dave_nonplayer()
    [row] = await db.db.query("SELECT phone, email FROM users WHERE id = $1", [dave["userId"]])
    maya = await on_the_phone(await world.player("Maya Chen"))
    by_phone = await api.post("/v1/people/search", headers=maya, json={"query": row["phone"]})
    assert dave["userId"] in [r["userId"] for r in by_phone.json()["results"]]
    by_email = await api.post("/v1/people/search", headers=maya, json={"query": row["email"]})
    assert dave["userId"] in [r["userId"] for r in by_email.json()["results"]]


async def test_new_message_finds_nonplaying_adult(api: httpx.AsyncClient) -> None:
    dave = await _dave_nonplayer()
    maya = await world.player("Maya Chen")
    found = await api.post("/v1/threads/search", headers=await on_the_phone(maya), json={"q": "Dave Kim"})
    assert found.status_code == 200, found.text[:200]
    people = found.json()["people"]
    assert dave["userId"] in [p["target"].get("userId") for p in people]
    assert maya["userId"] not in [p["target"].get("userId") for p in people]


async def test_default_list_stays_players_and_coaches(api: httpx.AsyncClient) -> None:
    dave = await _dave_nonplayer()
    maya = await on_the_phone(await world.player("Maya Chen"))
    found = await api.post("/v1/people/search", headers=maya, json={"query": ""})
    assert found.status_code == 200, found.text[:200]
    assert dave["userId"] not in [r["userId"] for r in found.json()["results"]]


async def test_hidden_adult_not_found_by_name(api: httpx.AsyncClient) -> None:
    dave = await _dave_nonplayer()
    await db.db.query("UPDATE users SET find_visibility = 'none' WHERE id = $1", [dave["userId"]])
    maya = await on_the_phone(await world.player("Maya Chen"))
    found = await api.post("/v1/people/search", headers=maya, json={"query": "Dave Kim"})
    assert dave["userId"] not in [r["userId"] for r in found.json()["results"]]


async def test_blocked_nonplaying_adult_not_found(api: httpx.AsyncClient) -> None:
    dave = await _dave_nonplayer()
    maya = await world.player("Maya Chen")
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [maya["userId"], dave["userId"]])
    found = await api.post("/v1/people/search", headers=await on_the_phone(maya), json={"query": "Dave Kim"})
    assert dave["userId"] not in [r["userId"] for r in found.json()["results"]]
    await db.db.query("DELETE FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2", [maya["userId"], dave["userId"]])
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [dave["userId"], maya["userId"]])
    found = await api.post("/v1/people/search", headers=await on_the_phone(maya), json={"query": "Dave Kim"})
    assert dave["userId"] not in [r["userId"] for r in found.json()["results"]]


async def test_child_never_found_by_name(api: httpx.AsyncClient) -> None:
    await _dave_nonplayer()
    maya = await on_the_phone(await world.player("Maya Chen"))
    found = await api.post("/v1/people/search", headers=maya, json={"query": "Noah Kim"})
    assert found.status_code == 200, found.text[:200]
    assert "Noah Kim" not in [r["name"] for r in found.json()["results"]]
