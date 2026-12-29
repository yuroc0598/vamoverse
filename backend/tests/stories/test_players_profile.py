import httpx

from app.core import db
from tests import world
from tests.stories.conftest import authed, fresh_phone, keyed, signup
from tests.stories.people import coach, player, player_id


async def profile(api: httpx.AsyncClient, headers: dict, user_id: str) -> httpx.Response:
    return await api.get(f"/v1/people/{user_id}", headers=headers)


async def profile_world(api: httpx.AsyncClient) -> dict:
    vera, vera_headers = await player("Vera Viewer")
    pat, pat_headers = await player("Pat Player")
    updated = await api.patch("/v1/me/account", headers=keyed(pat_headers), json={"findVisibility": "everyone", "city": "Fremont"})
    assert updated.status_code == 200, updated.text[:200]
    rated = await api.patch(f"/v1/players/{await player_id(pat['userId'])}", headers=keyed(pat_headers), json={"ntrp": 3.5})
    assert rated.status_code == 200, rated.text[:200]
    alex, alex_headers = await coach("Alex Coach")
    home = await api.patch("/v1/coach/settings", headers=keyed(alex_headers), json={"homeArea": "San Jose"})
    assert home.status_code == 200, home.text[:200]
    visible = await api.patch("/v1/me/account", headers=keyed(alex_headers), json={"findVisibility": "everyone"})
    assert visible.status_code == 200, visible.text[:200]
    return {"vera": vera, "vera_headers": vera_headers, "pat": pat, "pat_headers": pat_headers, "alex": alex, "alex_headers": alex_headers}


async def test_search_targets_provider_page_or_adult_profile(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await profile_world(api)
    found = await api.post("/v1/people/search", headers=w["vera_headers"], json={"query": ""})
    by_name = {r["name"]: r for r in found.json()["results"]}
    assert by_name["Alex Coach"]["target"] == {"kind": "provider", "slug": "alex-coach", "userId": None, "href": "/p/alex-coach"}
    assert by_name["Pat Player"]["target"] == {
        "kind": "adult",
        "slug": None,
        "userId": w["pat"]["userId"],
        "href": f"/players/{w['pat']['userId']}",
    }
    await db.db.query("UPDATE providers SET listed = true WHERE id = $1", [w["alex"]["providerId"]])
    await world.lesson(w["alex"], kind="group", title="Clinic", capacity=4, startDate=world.in_days(3))
    searched = await api.get("/v1/search", headers=w["vera_headers"])
    assert searched.status_code == 200, searched.text[:300]
    [card] = [p for p in searched.json()["people"] if p["name"] == "Alex Coach"]
    assert card["target"] == {"kind": "provider", "slug": "alex-coach", "userId": None, "href": "/p/alex-coach"}


async def test_profile_bounded_no_kids_contact_notes(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await profile_world(api)
    dave, dave_headers = await player("Dave Kim")
    visible = await api.patch("/v1/me/account", headers=keyed(dave_headers), json={"findVisibility": "everyone"})
    assert visible.status_code == 200, visible.text[:200]
    kid = await api.post(
        "/v1/players",
        headers=keyed(dave_headers),
        json={"displayName": "Mia Kim", "birthDate": "2014-03-03", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert kid.status_code == 201, kid.text[:300]
    got = await profile(api, w["vera_headers"], w["pat"]["userId"])
    assert got.status_code == 200, got.text[:300]
    assert sorted(got.json().keys()) == [
        "aboutMe",
        "blocked",
        "childCount",
        "children",
        "city",
        "connection",
        "follow",
        "followCounts",
        "invite",
        "name",
        "photoUrl",
        "ratingText",
        "role",
        "roleLabel",
        "target",
        "userId",
        "username",
    ]
    assert got.json()["userId"] == w["pat"]["userId"]
    assert got.json()["name"] == "Pat Player"
    assert got.json()["role"] == "player" and got.json()["roleLabel"] == "Player"
    assert got.json()["city"] == "Fremont" and got.json()["connection"] is None
    assert isinstance(got.json()["ratingText"], str)
    assert w["pat"]["playerId"] if "playerId" in w["pat"] else (await player_id(w["pat"]["userId"])) not in got.text
    _, viewer_headers = await coach("Coach Viewer")
    parent = await profile(api, viewer_headers, dave["userId"])
    assert parent.status_code == 200, parent.text[:300]
    text = parent.text
    for banned in ("Mia", "kids", "birth", "2014", "email", "phone", "example.com", "guardian"):
        assert banned.lower() not in text.lower(), banned
    for banned in ("example.com",):
        assert banned not in got.text
    [phone_row] = await db.db.query("SELECT phone FROM users WHERE id = $1", [w["pat"]["userId"]])
    assert phone_row["phone"] not in got.text


async def test_profile_reports_connection_state(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await profile_world(api)
    assert (await profile(api, w["vera_headers"], w["pat"]["userId"])).json()["connection"] is None
    asked = await api.post("/v1/connection-requests", headers=keyed(w["vera_headers"]), json={"userId": w["pat"]["userId"]})
    assert asked.status_code == 201, asked.text[:200]
    assert (await profile(api, w["vera_headers"], w["pat"]["userId"])).json()["connection"] == "sent"
    assert (await profile(api, w["pat_headers"], w["vera"]["userId"])).json()["connection"] == "received"
    await api.patch("/v1/me/account", headers=keyed(w["alex_headers"]), json={"findVisibility": "everyone"})
    asked = await api.post("/v1/connection-requests", headers=keyed(w["alex_headers"]), json={"userId": w["pat"]["userId"]})
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=keyed(w["pat_headers"]))
    assert accepted.status_code == 201, accepted.text[:300]
    as_coach = (await profile(api, w["alex_headers"], w["pat"]["userId"])).json()
    assert as_coach["connection"] == "connected"
    assert "playerId" not in as_coach


async def test_profile_not_found_cases(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await profile_world(api)
    _, dave_headers = await player("Dave Kim")
    kid = await api.post(
        "/v1/players",
        headers=keyed(dave_headers),
        json={"displayName": "Mia Kim", "birthDate": "2014-03-03", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert (await profile(api, w["vera_headers"], "usr_missing")).status_code == 404
    assert (await profile(api, w["vera_headers"], kid.json()["id"])).status_code == 404
    opened = await profile(api, w["vera_headers"], w["vera"]["userId"])
    assert opened.status_code == 200, opened.text[:300]
    assert opened.json()["userId"] == w["vera"]["userId"]
    gone, gone_headers = await player("Gone Player")
    visible = await api.patch("/v1/me/account", headers=keyed(gone_headers), json={"findVisibility": "everyone"})
    assert visible.status_code == 200, visible.text[:200]
    assert (await profile(api, w["vera_headers"], gone["userId"])).status_code == 200
    await db.db.query("UPDATE users SET deleted_at = now(), display_name = 'Deleted user' WHERE id = $1", [gone["userId"]])
    assert (await profile(api, w["vera_headers"], gone["userId"])).status_code == 404
    found = await api.post("/v1/people/search", headers=w["vera_headers"], json={"query": ""})
    assert gone["userId"] not in [r["userId"] for r in found.json()["results"]]
    token_headers = await _signup_unfinished(api, "Unfinished")
    [uid] = await db.db.query("SELECT id FROM users WHERE display_name = 'Unfinished'")
    assert (await profile(api, w["vera_headers"], uid["id"])).status_code == 404
    assert token_headers is not None


async def test_profile_stays_open_across_blocks_and_visibility(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await profile_world(api)
    assert (await profile(api, w["vera_headers"], w["pat"]["userId"])).status_code == 200
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [w["vera"]["userId"], w["pat"]["userId"]])
    mine = await profile(api, w["vera_headers"], w["pat"]["userId"])
    assert mine.status_code == 200, mine.text[:300]
    assert (mine.json()["blocked"], mine.json()["connection"], mine.json()["follow"]) == (
        "byMe",
        None,
        {"following": False, "followedBy": False, "connected": False},
    )
    theirs = await profile(api, w["pat_headers"], w["vera"]["userId"])
    assert theirs.status_code == 200, theirs.text[:300]
    assert (theirs.json()["blocked"], theirs.json()["connection"], theirs.json()["follow"]) == (
        "byThem",
        None,
        {"following": False, "followedBy": False, "connected": False},
    )
    await db.db.query("DELETE FROM user_blocks")
    assert (await profile(api, w["vera_headers"], w["pat"]["userId"])).status_code == 200
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [w["alex"]["providerId"], w["vera"]["userId"]])
    biz = await profile(api, w["vera_headers"], w["alex"]["userId"])
    assert biz.status_code == 200, biz.text[:300]
    assert biz.json()["blocked"] == "byThem"
    await db.db.query("DELETE FROM provider_blocks")
    assert (await profile(api, w["vera_headers"], w["alex"]["userId"])).status_code == 200
    olive, olive_headers = await player("Olive Private")
    hidden = await api.patch("/v1/me/account", headers=keyed(olive_headers), json={"findVisibility": "connections"})
    assert hidden.status_code == 200, hidden.text[:200]
    assert (await profile(api, w["vera_headers"], olive["userId"])).status_code == 200
    asked = await api.post("/v1/connection-requests", headers=keyed(w["vera_headers"]), json={"userId": w["pat"]["userId"]})
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=keyed(w["pat_headers"]))
    assert accepted.status_code == 201, accepted.text[:300]
    await api.patch("/v1/me/account", headers=keyed(w["pat_headers"]), json={"findVisibility": "connections"})
    assert (await profile(api, w["vera_headers"], w["pat"]["userId"])).json()["connection"] == "connected"
    await api.patch("/v1/me/account", headers=keyed(w["pat_headers"]), json={"findVisibility": "none"})
    assert (await profile(api, w["vera_headers"], w["pat"]["userId"])).status_code == 200


async def test_non_player_open_to_everyone(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await profile_world(api)
    quiet, quiet_headers = await player("Quiet Adult")
    visible = await api.patch("/v1/me/account", headers=keyed(quiet_headers), json={"findVisibility": "everyone"})
    assert visible.status_code == 200, visible.text[:200]
    await db.db.query("UPDATE users SET plays_tennis = false WHERE id = $1", [quiet["userId"]])
    opened = await profile(api, w["vera_headers"], quiet["userId"])
    assert opened.status_code == 200, opened.text[:300]
    assert opened.json()["name"] == "Quiet Adult"
    assert (await profile(api, w["alex_headers"], quiet["userId"])).json()["name"] == "Quiet Adult"
    found = await api.post("/v1/people/search", headers=w["vera_headers"], json={"query": "Quiet"})
    assert [r["name"] for r in found.json()["results"]] == ["Quiet Adult"]
    found = await api.post("/v1/people/search", headers=w["alex_headers"], json={"query": "Quiet"})
    assert [r["name"] for r in found.json()["results"]] == ["Quiet Adult"]


async def test_profile_needs_adult_confirmation(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await profile_world(api)
    odd, odd_headers = await player("Odd Unconfirmed")
    visible = await api.patch("/v1/me/account", headers=keyed(odd_headers), json={"findVisibility": "everyone"})
    assert visible.status_code == 200, visible.text[:200]
    assert (await profile(api, w["vera_headers"], odd["userId"])).status_code == 200
    await db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [odd["userId"]])
    assert (await profile(api, w["vera_headers"], odd["userId"])).status_code == 404
    assert (await profile(api, w["alex_headers"], odd["userId"])).status_code == 404
    legacy = await api.post("/v1/people/search", headers=w["vera_headers"], json={"query": "Odd", "adultOnly": True})
    assert legacy.json()["results"] == []
    legacy = await api.post("/v1/people/search", headers=w["alex_headers"], json={"query": "Odd", "adultOnly": True})
    assert legacy.json()["results"] == []
    legacy = await api.post("/v1/people/search", headers=w["vera_headers"], json={"query": "Odd"})
    assert [r["name"] for r in legacy.json()["results"]] == ["Odd Unconfirmed"]
    whole = await api.post("/v1/people/search", headers=w["vera_headers"], json={"query": "", "adultOnly": True})
    assert odd["userId"] not in [r["userId"] for r in whole.json()["results"]]


async def _signup_unfinished(api: httpx.AsyncClient, name: str) -> dict:

    token = await signup(api, fresh_phone(), name)
    return authed(token)
