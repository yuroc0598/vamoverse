import re

import httpx

from app.core import db
from tests.api.people import delete_account
from tests.stories.conftest import authed, fresh_phone, keyed, signup
from tests.stories.people import player


async def username_of(api: httpx.AsyncClient, headers: dict) -> str:
    me = await api.get("/v1/me/account", headers=headers)
    assert me.status_code == 200, me.text[:200]
    return me.json()["username"]


async def suggest(api: httpx.AsyncClient, headers: dict, name: str) -> str:
    got = await api.post("/v1/me/username-suggestions", headers=headers, json={"name": name})
    assert got.status_code == 200, got.text[:200]
    return got.json()["username"]


async def test_signup_makes_username_or_takes_picked(api: httpx.AsyncClient, database: db.Db) -> None:
    maya, maya_headers = await player("Maya Chen")
    assert await username_of(api, maya_headers) == "mayachen"
    account = await api.get("/v1/me/account", headers=maya_headers)
    assert account.json()["username"] == "mayachen"
    twin, twin_headers = await player("Maya Chen")
    assert twin["userId"] != maya["userId"]

    assert re.match(r"^mayachen\d{1,4}$", await username_of(api, twin_headers))
    fresh_token = await signup(api, fresh_phone(), "Pat")
    fresh_headers = authed(fresh_token)
    assert re.match(r"^mayachen\d{1,4}$", await suggest(api, fresh_headers, "Maya Chen"))
    taken = await api.post(
        "/v1/me/onboarding",
        headers=keyed(fresh_headers),
        json={"displayName": "Pat Lee", "username": "MAYACHEN", "adult": True, "playsTennis": True, "level": {"tier": "beginner"}},
    )
    assert taken.status_code == 409, taken.text[:300]
    assert taken.json()["error"]["message"] == "@mayachen is taken. Try another."
    assert taken.json()["error"]["details"] == {"reason": "username_taken", "field": "username"}
    done = await api.post(
        "/v1/me/onboarding",
        headers=keyed(fresh_headers),
        json={"displayName": "Pat Lee", "username": "@PatL", "adult": True, "playsTennis": True, "level": {"tier": "beginner"}},
    )
    assert done.status_code == 200, done.text[:300]
    assert await username_of(api, fresh_headers) == "patl"
    assert (await suggest(api, fresh_headers, "É")).startswith("eplayer")


async def test_username_change_rules(api: httpx.AsyncClient, database: db.Db) -> None:
    _, maya_headers = await player("Maya Chen")
    _, dana_headers = await player("Dana Cruz")
    changed = await api.patch("/v1/me/account", headers=keyed(maya_headers), json={"username": " @AlexRivera.Tennis "})
    assert changed.status_code == 200, changed.text[:200]
    assert await username_of(api, maya_headers) == "alexrivera.tennis"
    changed = await api.patch("/v1/me/account", headers=keyed(maya_headers), json={"username": "Maya_C"})
    assert changed.status_code == 200, changed.text[:200]
    assert await username_of(api, maya_headers) == "maya_c"
    clash = await api.patch("/v1/me/account", headers=keyed(dana_headers), json={"username": "MAYA_C"})
    assert clash.status_code == 409, clash.text[:200]
    assert clash.json()["error"]["message"] == "@maya_c is taken. Try another."
    assert clash.json()["error"]["details"]["reason"] == "username_taken"
    for bad in ("ab", "has space", "a" * 21, "dash-name", "é_name"):
        refused = await api.patch("/v1/me/account", headers=keyed(dana_headers), json={"username": bad})
        assert refused.status_code == 422, refused.text[:200]
        assert "Use 3 to 20 letters, numbers, dots or underscores." in refused.json()["error"]["message"]
    reserved = await api.patch("/v1/me/account", headers=keyed(dana_headers), json={"username": "Admin"})
    assert reserved.status_code == 422, reserved.text[:200]
    assert reserved.json()["error"]["details"]["reason"] == "username_reserved"
    assert await username_of(api, dana_headers) == "danacruz"


async def test_username_freed_on_delete(api: httpx.AsyncClient, database: db.Db) -> None:
    _, maya_headers = await player("Maya Chen")
    deleted = await delete_account(api, keyed(maya_headers))
    assert deleted.status_code in (200, 204), deleted.text[:300]
    _, next_headers = await player("Maya Chen")
    assert await username_of(api, next_headers) == "mayachen"
