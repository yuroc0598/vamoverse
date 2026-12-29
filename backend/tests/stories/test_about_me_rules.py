import httpx
import pytest

from app.core import db as _db
from tests import world
from tests.api.people import delete_account, on_the_phone, refusal


async def _about(user_id: str) -> str | None:
    [row] = await _db.db.query("SELECT about_me FROM users WHERE id = $1", [user_id])
    return row["about_me"]


async def _set(api: httpx.AsyncClient, headers: dict, body: dict) -> httpx.Response:
    return await api.patch("/v1/me/account", headers=headers, json=body)


async def test_about_me_normalizes_counts_code_points_and_autosaves(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Chen")
    phone = await on_the_phone(person)
    assert (await _set(api, phone, {"aboutMe": "\u00a0\u00a0\n\t "})).status_code == 200
    assert await _about(person["userId"]) is None
    assert (await _set(api, phone, {"aboutMe": "\u00a0a\u00a0b\tc\u00a0"})).status_code == 200
    assert await _about(person["userId"]) == "a\u00a0b\tc"
    family = "👨‍👩‍👧‍👦"
    assert len([*family]) == 7
    assert (await _set(api, phone, {"aboutMe": family * 71})).status_code == 200
    stored = await _about(person["userId"])
    assert stored is not None and len([*stored]) == 497
    assert refusal(await _set(api, phone, {"aboutMe": family * 72})) == (422, "invalid_input", "about_me_too_long")
    assert (await _set(api, phone, {"aboutMe": "🎾" * 500})).status_code == 200
    assert refusal(await _set(api, phone, {"aboutMe": "🎾" * 501})) == (422, "invalid_input", "about_me_too_long")
    assert refusal(await _set(api, phone, {"aboutMe": "b" * 501})) == (422, "invalid_input", "about_me_too_long")
    for _ in range(3):
        assert (await _set(api, phone, {"aboutMe": "Same text"})).status_code == 200
    assert await _about(person["userId"]) == "Same text"


async def test_about_me_refuses_controls_and_writes_nothing_else(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Chen")
    phone = await on_the_phone(person)
    assert (await _set(api, phone, {"city": "Fremont", "aboutMe": "Before"})).status_code == 200
    for bad in ("a\x00b", "a\x07b", "a\x1bb", "a\x7fb"):
        assert refusal(await _set(api, phone, {"city": "Oakland", "aboutMe": bad})) == (422, "invalid_input", "about_me_invalid")
    assert (await _set(api, phone, {"aboutMe": "Tab\there"})).status_code == 200
    assert await _about(person["userId"]) == "Tab\there"
    assert refusal(await _set(api, phone, {"city": "Oakland", "aboutMe": "x" * 501})) == (422, "invalid_input", "about_me_too_long")
    assert (await api.get("/v1/me/account", headers=phone)).json()["city"] == "Fremont"


async def test_about_me_cleared_on_delete(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Chen")
    phone = await on_the_phone(person)
    assert (await _set(api, phone, {"aboutMe": "Hello"})).status_code == 200
    gone = await delete_account(api, phone)
    assert gone.status_code in (200, 204), gone.text[:200]
    assert await _about(person["userId"]) is None


async def test_about_me_shows_on_every_profile(api: httpx.AsyncClient) -> None:
    viewer = await world.player("Vera Viewer")
    pat = await world.player("Pat Player")
    seeker = await on_the_phone(viewer)
    assert (await api.get(f"/v1/people/{pat['userId']}", headers=seeker)).json()["aboutMe"] is None
    assert (await _set(api, await on_the_phone(pat), {"aboutMe": "Hitting partner wanted."})).status_code == 200
    assert (await api.get(f"/v1/people/{pat['userId']}", headers=seeker)).json()["aboutMe"] == "Hitting partner wanted."
    assert (await _set(api, await on_the_phone(pat), {"findVisibility": "none"})).status_code == 200
    opened = await api.get(f"/v1/people/{pat['userId']}", headers=seeker)
    assert opened.status_code == 200
    assert opened.json()["aboutMe"] == "Hitting partner wanted."


async def test_about_me_never_leaks_into_search_or_kids(api: httpx.AsyncClient) -> None:
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    parent = await world.player("Dave Kim")
    assert (await _set(api, await on_the_phone(parent), {"aboutMe": "Tennis dad, 4.0 baseline grinder"})).status_code == 200
    await world.junior(parent, "Leo Kim", 2014)
    found = await api.post("/v1/people/search", headers=seeker, json={"query": "grinder"})
    assert found.status_code == 200, found.text[:200]
    assert found.json()["results"] == []
    profile = await api.get(f"/v1/people/{parent['userId']}", headers=seeker)
    assert profile.json()["aboutMe"] == "Tennis dad, 4.0 baseline grinder"
    [mine, junior] = (await api.get("/v1/players", headers=await on_the_phone(parent))).json()["items"]
    assert "aboutMe" not in mine and "aboutMe" not in junior


CANARY = "canary-about-me-text"


async def _profile(api: httpx.AsyncClient, headers: dict, user_id: str) -> httpx.Response:
    return await api.get(f"/v1/people/{user_id}", headers=headers)


@pytest.mark.parametrize("surface", ["profile", "coach_page", "search", "players_list", "guardian_profile", "deleted_coach_page"])
async def test_about_me_shows_only_where_it_belongs(api: httpx.AsyncClient, surface: str) -> None:
    viewer = await world.player("Vera Viewer")
    seeker = await on_the_phone(viewer)
    coach = await world.coach("Alex Coach")
    await _db.db.query("UPDATE providers SET safety_status = 'verified', listed = true WHERE id = $1", [coach["providerId"]])
    coach_phone = await on_the_phone(coach)
    assert (await api.patch("/v1/coach/settings", headers=coach_phone, json={"headline": "Twenty years of coaching."})).status_code == 200
    assert (await api.patch("/v1/me/account", headers=coach_phone, json={"aboutMe": "I grew up on clay."})).status_code == 200
    if surface == "profile":
        pat = await world.player("Pat Player")
        assert (await _set(api, await on_the_phone(pat), {"aboutMe": CANARY})).status_code == 200
        assert (await _profile(api, seeker, pat["userId"])).json()["aboutMe"] == CANARY
        assert (await _set(api, await on_the_phone(pat), {"findVisibility": "connections"})).status_code == 200
        hidden = await _profile(api, seeker, pat["userId"])
        assert hidden.status_code == 200
        assert hidden.json()["aboutMe"] == CANARY
        assert (await _set(api, await on_the_phone(pat), {"findVisibility": "everyone"})).status_code == 200
        asked = await api.post("/v1/connection-requests", headers=seeker, json={"userId": pat["userId"]})
        assert asked.status_code == 201, asked.text[:200]
        [incoming] = (await api.get("/v1/connection-requests", headers=await on_the_phone(pat))).json()["incoming"]
        blocked = await api.post(f"/v1/connection-requests/{incoming['requestId']}/block", headers=await on_the_phone(pat))
        assert blocked.status_code == 204, blocked.text[:200]
        shut = await _profile(api, seeker, pat["userId"])
        assert shut.status_code == 200
        assert shut.json()["aboutMe"] == CANARY
    elif surface == "coach_page":
        page = await api.get("/v1/coaches/alex-coach", headers=seeker)
        assert page.status_code == 200, page.text[:200]
        assert page.json()["provider"]["aboutMe"] == "I grew up on clay."
        assert page.json()["provider"]["headline"] == "Twenty years of coaching."
        assert (await api.patch("/v1/coach/settings", headers=coach_phone, json={"headline": "New bio."})).status_code == 200
        again = await api.get("/v1/coaches/alex-coach", headers=seeker)
        assert again.json()["provider"]["aboutMe"] == "I grew up on clay."
        assert again.json()["provider"]["headline"] == "New bio."
    elif surface == "search":
        pat = await world.player("Pat Player")
        assert (await _set(api, await on_the_phone(pat), {"aboutMe": CANARY})).status_code == 200
        found = await api.post("/v1/people/search", headers=seeker, json={"query": "Pat"})
        assert found.status_code == 200, found.text[:200]
        assert CANARY not in found.text
        assert "aboutMe" not in found.json()["results"][0]
    elif surface == "players_list":
        assert "aboutMe" not in (await api.get("/v1/players", headers=coach_phone)).json()["items"][0]
    elif surface == "guardian_profile":
        dad = await world.player("Dave Parent")
        assert (await _set(api, await on_the_phone(dad), {"aboutMe": "Dad of two juniors."})).status_code == 200
        await world.junior(dad, "Leo Cruz", 2014)
        seen = await _profile(api, seeker, dad["userId"])
        assert seen.status_code == 200, seen.text[:200]
        assert seen.json()["aboutMe"] == "Dad of two juniors."
        assert "Leo" not in seen.text
        columns = await _db.db.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'players'")
        assert "about_me" not in [row["column_name"] for row in columns]
    elif surface == "deleted_coach_page":
        gone = await delete_account(api, coach_phone)
        assert gone.status_code in (200, 204), gone.text[:200]
        assert (await api.get("/v1/coaches/alex-coach", headers=seeker)).status_code == 404
        assert await _about(coach["userId"]) is None
