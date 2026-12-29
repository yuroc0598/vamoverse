import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _person(api: httpx.AsyncClient, name: str) -> tuple[dict, dict]:
    person = await world.player(name)
    return person, await on_the_phone(person)


async def _privacy(api: httpx.AsyncClient, headers: dict) -> dict:
    seen = await api.get("/v1/me/privacy", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def test_privacy_defaults_and_sets_per_channel(api: httpx.AsyncClient) -> None:
    _, phone = await _person(api, "Maya Chen")
    assert await _privacy(api, phone) == {
        "findByName": "everyone",
        "findByUsername": "everyone",
        "findByPhone": "everyone",
        "findByEmail": "everyone",
        "hasJunior": False,
        "juniorNames": [],
    }
    changed = await api.patch("/v1/me/privacy", headers=phone, json={"findByPhone": "none"})
    assert changed.status_code == 200, changed.text[:200]
    assert changed.json()["findByPhone"] == "none"
    assert changed.json()["findByName"] == "everyone"
    assert (await _privacy(api, phone))["findByEmail"] == "everyone"


async def test_juniors_cap_at_connections(api: httpx.AsyncClient) -> None:
    person, phone = await _person(api, "Young Player")
    await _db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [person["userId"]])
    assert refusal(await api.patch("/v1/me/privacy", headers=phone, json={"findByName": "everyone"})) == (
        403,
        "forbidden",
        "junior_cap",
    )
    changed = await api.patch("/v1/me/privacy", headers=phone, json={"findByName": "connections"})
    assert changed.status_code == 200, changed.text[:200]
    assert changed.json()["findByName"] == "connections"


async def test_guardian_juniors_listed_for_the_kids_note(api: httpx.AsyncClient) -> None:
    person, phone = await _person(api, "Dave Kim")
    await world.junior(person, "Noah Kim", 2016)
    assert await _privacy(api, phone) == {
        "findByName": "everyone",
        "findByUsername": "everyone",
        "findByPhone": "everyone",
        "findByEmail": "everyone",
        "hasJunior": True,
        "juniorNames": ["Noah Kim"],
    }


async def test_legacy_account_update_leaves_channels_alone(api: httpx.AsyncClient) -> None:
    _, phone = await _person(api, "Maya Chen")
    updated = await api.patch("/v1/me/account", headers=phone, json={"findVisibility": "none"})
    assert updated.status_code == 200, updated.text[:200]
    assert await _privacy(api, phone) == {
        "findByName": "everyone",
        "findByUsername": "everyone",
        "findByPhone": "everyone",
        "findByEmail": "everyone",
        "hasJunior": False,
        "juniorNames": [],
    }


async def test_switch_flips_never_touch_the_overall_switch(api: httpx.AsyncClient) -> None:
    person, phone = await _person(api, "Maya Chen")
    changed = await api.patch(
        "/v1/me/privacy", headers=phone, json={"findByName": "none", "findByUsername": "none", "findByPhone": "none", "findByEmail": "none"}
    )
    assert changed.status_code == 200, changed.text[:200]
    [row] = await _db.db.query("SELECT find_visibility AS v FROM users WHERE id = $1", [person["userId"]])
    assert row["v"] == "everyone"
    back = await api.patch("/v1/me/privacy", headers=phone, json={"findByName": "everyone"})
    assert back.status_code == 200, back.text[:200]
    [row] = await _db.db.query("SELECT find_visibility AS v FROM users WHERE id = $1", [person["userId"]])
    assert row["v"] == "everyone"


async def test_empty_privacy_patch_changes_nothing(api: httpx.AsyncClient) -> None:
    _, phone = await _person(api, "Maya Chen")
    before = await _privacy(api, phone)
    same = await api.patch("/v1/me/privacy", headers=phone, json={})
    assert same.status_code == 200, same.text[:200]
    assert same.json() == before
