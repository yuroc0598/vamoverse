import re

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import authed, fresh_phone, keyed, signup
from tests.stories.people import book, coach, kids, player, player_id
from tests.stories.test_connection_requests import findable
from tests.stories.test_people_visibility import search_names


async def search(api: httpx.AsyncClient, headers: dict, query: str) -> httpx.Response:
    return await api.post("/v1/people/search", headers=headers, json={"query": query})


async def connect_pair(api: httpx.AsyncClient, from_headers: dict, to: dict, to_headers: dict) -> str:
    await api.patch("/v1/me/account", headers=keyed(to_headers), json={"findVisibility": "everyone"})
    asked = await api.post("/v1/connection-requests", headers=keyed(from_headers), json={"userId": to["userId"]})
    assert asked.status_code == 201, asked.text[:200]
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=keyed(to_headers))
    assert accepted.status_code == 201, accepted.text[:300]
    return accepted.json()["threadId"]


async def test_search_roles_area_and_rating(api: httpx.AsyncClient, database: db.Db) -> None:
    _, alex_headers = await coach("Alex Rivera")
    home = await api.patch("/v1/coach/settings", headers=keyed(alex_headers), json={"homeArea": "Palo Alto"})
    assert home.status_code == 200, home.text[:200]
    sam, sam_headers = await coach("Alexa Hit")
    hitting = await api.patch("/v1/coach/settings", headers=keyed(sam_headers), json={"offersHitting": True, "offersCoaching": False})
    assert hitting.status_code == 200, hitting.text[:200]
    maya, maya_headers = await findable(api, "Alexis Moore")
    city = await api.patch("/v1/me/account", headers=keyed(maya_headers), json={"city": "San Jose"})
    assert city.status_code == 200, city.text[:200]
    _, dana_headers = await player("Dana")
    found = await search(api, dana_headers, "ale")
    assert [(r["name"], r["role"], r["roleLabel"], r["city"]) for r in found.json()["results"]] == [
        ("Alex Rivera", "coach", "Coach", "Palo Alto"),
        ("Alexa Hit", "hitter", "Paid hitter", None),
        ("Alexis Moore", "player", "Player", "San Jose"),
    ]
    [row] = [r for r in found.json()["results"] if r["name"] == "Alexis Moore"]
    assert row["userId"] == maya["userId"] and row["providerId"] is None and row["ratingText"] == "Intermediate" and row["kids"] == []
    assert row["playerId"] == await player_id(maya["userId"])
    [hit] = [r for r in found.json()["results"] if r["name"] == "Alexa Hit"]
    assert hit["providerId"] == sam["providerId"]
    assert await search_names(api, dana_headers, "Dana") == ["Dana"]


async def test_search_never_returns_kids(api: httpx.AsyncClient, database: db.Db) -> None:
    _, teacher_headers = await coach("Alex Rivera")
    dave, dave_headers = await player("Dave Kim")
    await api.patch("/v1/me/account", headers=keyed(dave_headers), json={"findVisibility": "everyone"})
    (mia,) = await kids(dave, ("Mia Kim",), tier="green_ball")
    await db.db.query("UPDATE players SET birth_date = '2014-03-03' WHERE id = $1", [mia["id"]])
    _, maya_headers = await player("Maya")
    assert await search_names(api, maya_headers, "Mia") == []
    assert await search_names(api, teacher_headers, "Mia") == []
    kim = await search(api, maya_headers, "Kim")
    assert [(r["name"], r["kids"]) for r in kim.json()["results"]] == [("Dave Kim", [])]
    kim_coach = await search(api, teacher_headers, "Kim")
    assert [(r["name"], r["kids"]) for r in kim_coach.json()["results"]] == [("Dave Kim", [])]
    code = await _invite_code(api, teacher_headers)
    joined = await api.post("/v1/me/coaches", headers=keyed(dave_headers), json={"code": code, "playerId": mia["id"]})
    assert joined.status_code == 201, joined.text[:300]
    kim_coach = await search(api, teacher_headers, "Kim")
    [dave_row] = [r for r in kim_coach.json()["results"] if r["name"] == "Dave Kim"]
    assert [(k["name"], sorted(k.keys())) for k in dave_row["kids"]] == [("Mia Kim", ["age", "name", "playerId"])]
    assert isinstance(dave_row["kids"][0]["age"], int)


async def test_search_lists_non_playing_parent_for_players_and_coaches(api: httpx.AsyncClient, database: db.Db) -> None:
    _, teacher_headers = await coach("Alex Rivera")
    token = await signup(api, fresh_phone(), "Pat Parent")
    done = await api.post(
        "/v1/me/onboarding",
        headers=authed(token),
        json={
            "displayName": "Pat Parent",
            "adult": True,
            "playsTennis": False,
            "booksForKids": True,
            "kids": [{"displayName": "Leo", "birthDate": "2015-01-01", "guardianConsent": True, "level": {"tier": "green_ball"}}],
        },
    )
    assert done.status_code == 200, done.text[:300]
    [pid] = await db.db.query("SELECT id FROM users WHERE display_name = 'Pat Parent'")
    await db.db.query("UPDATE users SET find_visibility = 'everyone' WHERE id = $1", [pid["id"]])
    _, maya_headers = await player("Maya")
    assert await search_names(api, maya_headers, "Pat") == ["Pat Parent"]
    assert await search_names(api, teacher_headers, "Pat") == ["Pat Parent"]


async def test_search_phone_full_match_verified_only(api: httpx.AsyncClient, database: db.Db) -> None:
    maya, _ = await findable(api, "Maya")
    _, dana_headers = await player("Dana")
    [row] = await db.db.query("SELECT phone FROM users WHERE id = $1", [maya["userId"]])
    phone: str = row["phone"]
    partial = await search(api, dana_headers, phone[2:8])
    assert partial.json()["results"] == []
    full = await search(api, dana_headers, f"({phone[2:5]}) {phone[5:8]}-{phone[8:]}")
    assert full.json()["phone"] == phone
    assert [r["name"] for r in full.json()["results"]] == ["Maya"]
    await db.db.query("UPDATE users SET phone_verified_at = NULL WHERE id = $1", [maya["userId"]])
    unverified = await search(api, dana_headers, phone)
    assert unverified.json()["phone"] == phone
    assert unverified.json()["results"] == []
    named = await search(api, dana_headers, "Maya")
    assert named.json()["phone"] is None


async def test_search_follows_find_visibility(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    _, sam_headers = await coach("Sam Hit")
    await api.patch("/v1/coach/settings", headers=keyed(sam_headers), json={"offersHitting": True, "offersCoaching": False})
    group = await world.lesson(teacher, capacity=4)
    maya, maya_headers = await player("Maya")
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await book(api, maya, row["id"])
    _, dana_headers = await player("Dana")
    friend, friend_headers = await player("Friend")
    await connect_pair(api, maya_headers, friend, friend_headers)
    await api.patch("/v1/me/account", headers=keyed(maya_headers), json={"findVisibility": "connections"})
    account = await api.get("/v1/me/account", headers=teacher_headers)
    assert account.json()["findVisibility"] == "everyone"
    assert await search_names(api, dana_headers, "Alex") == ["Alex Rivera"]
    assert await search_names(api, dana_headers, "Sam") == ["Sam Hit"]
    assert await search_names(api, dana_headers, "Maya") == []
    [phone_row] = await db.db.query("SELECT phone FROM users WHERE id = $1", [maya["userId"]])
    assert (await search(api, dana_headers, phone_row["phone"])).json()["results"] == []
    assert (await search(api, dana_headers, "@mayachen")).json()["results"] == []
    hidden = await api.post("/v1/threads", headers=keyed(dana_headers), json={"userId": maya["userId"]})
    assert hidden.status_code == 201, hidden.text[:200]
    assert hidden.json()["threadId"]
    assert await search_names(api, teacher_headers, "Maya") == ["Maya"]
    assert await search_names(api, friend_headers, "Maya") == ["Maya"]
    await api.patch("/v1/me/account", headers=keyed(maya_headers), json={"findVisibility": "none"})
    assert await search_names(api, dana_headers, "Maya") == []
    assert await search_names(api, teacher_headers, "Maya") == []
    assert await search_names(api, friend_headers, "Maya") == []
    still = await api.post("/v1/threads", headers=keyed(maya_headers), json={"userId": friend["userId"]})
    assert still.status_code == 201, still.text[:300]
    contacts = await api.get("/v1/threads/contacts", headers=teacher_headers)
    assert [s["label"] for s in contacts.json()["students"]] == ["Maya"]
    await api.patch("/v1/me/account", headers=keyed(maya_headers), json={"findVisibility": "everyone"})
    assert await search_names(api, dana_headers, "Maya") == ["Maya"]


async def test_search_finds_brand_new_players_and_parents(api: httpx.AsyncClient, database: db.Db) -> None:
    _, teacher_headers = await coach("Alex Rivera")
    nina, _ = await player("Nina New")
    token = await signup(api, fresh_phone(), "Pat Parent")
    done = await api.post(
        "/v1/me/onboarding",
        headers=authed(token),
        json={
            "displayName": "Pat Parent",
            "adult": True,
            "playsTennis": False,
            "booksForKids": True,
            "kids": [{"displayName": "Leo", "birthDate": "2015-01-01", "guardianConsent": True, "level": {"tier": "green_ball"}}],
        },
    )
    assert done.status_code == 200, done.text[:300]
    assert nina["userId"] is not None
    assert await search_names(api, teacher_headers, "Nina") == ["Nina New"]
    assert await search_names(api, teacher_headers, "Pat") == ["Pat Parent"]
    assert await search_names(api, teacher_headers, "Leo") == []


async def test_search_leaves_out_blocked_pairs(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    maya, maya_headers = await player("Maya")
    dana, dana_headers = await player("Dana")
    thread_id = await connect_pair(api, maya_headers, dana, dana_headers)
    await api.patch("/v1/me/account", headers=keyed(maya_headers), json={"findVisibility": "everyone"})
    blocked = await api.put(f"/v1/threads/{thread_id}/block", headers=dana_headers)
    assert blocked.status_code == 204, blocked.text[:200]
    assert await search_names(api, maya_headers, "Dana") == []
    assert await search_names(api, dana_headers, "Maya") == []
    unblocked = await api.delete(f"/v1/threads/{thread_id}/block", headers=dana_headers)
    assert unblocked.status_code == 204, unblocked.text[:200]
    assert await search_names(api, maya_headers, "Dana") == ["Dana"]
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], maya["userId"]])
    assert await search_names(api, teacher_headers, "Maya") == []
    assert await search_names(api, maya_headers, "Alex") == []


async def test_search_needs_sign_in_and_allows_thirty_a_minute(api: httpx.AsyncClient, database: db.Db) -> None:
    guest = await api.post("/v1/people/search", json={"query": "Maya"})
    assert guest.status_code == 401, guest.text[:200]
    _, dana_headers = await player("Dana")
    for _ in range(30):
        limited = await search(api, dana_headers, "Maya")
        assert limited.status_code == 200, limited.text[:200]
    throttled = await search(api, dana_headers, "Maya")
    assert throttled.status_code == 429, throttled.text[:200]


async def _invite_code(api: httpx.AsyncClient, coach_headers: dict) -> str:

    page = (await api.get("/v1/coach/invite-page", headers=coach_headers)).json()["inviteUrl"]
    return re.search(r"invite=([0-9a-f]+)", page).group(1)


async def test_search_with_no_matches_is_empty(api: httpx.AsyncClient, database: db.Db) -> None:

    _, headers = await player("No Match Searcher")
    found = await search(api, headers, "zzqqxxnomatch")
    assert found.status_code == 200, found.text[:200]
    assert found.json()["results"] == []


async def test_single_character_search_is_empty(api: httpx.AsyncClient, database: db.Db) -> None:

    _, headers = await player("Single Searcher")
    found = await search(api, headers, "x")
    assert found.status_code == 200, found.text[:200]
    assert found.json()["results"] == []
    near = await api.post("/v1/people/search", headers=headers, json={"query": "x", "nearMiles": 25})
    assert near.status_code == 200, near.text[:200]
    assert near.json()["results"] == []
    assert near.json()["nearApplied"] is False
