import json

import httpx

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.people import coach, player, player_id


async def search(api: httpx.AsyncClient, headers: dict, query: str = "", **filters) -> dict:
    found = await api.post("/v1/people/search", headers=headers, json={"query": query, **filters})
    assert found.status_code == 200, found.text[:300]
    return found.json()


async def names(api: httpx.AsyncClient, headers: dict, query: str = "", **filters) -> list[str]:
    return [r["name"] for r in (await search(api, headers, query, **filters))["results"]]


async def plain(api: httpx.AsyncClient, name: str, city: str | None, ntrp: float | None) -> tuple[dict, dict]:
    person, headers = await player(name)
    body: dict = {"findVisibility": "everyone"}
    if city is not None:
        body["city"] = city
    updated = await api.patch("/v1/me/account", headers=keyed(headers), json=body)
    assert updated.status_code == 200, updated.text[:200]
    if ntrp is not None:
        rated = await api.patch(f"/v1/players/{await player_id(person['userId'])}", headers=keyed(headers), json={"ntrp": ntrp})
        assert rated.status_code == 200, rated.text[:200]
    return person, headers


async def provider(api: httpx.AsyncClient, name: str, city: str, coaching: bool, hitting: bool) -> tuple[dict, dict]:
    teacher, headers = await coach(name)
    updated = await api.patch(
        "/v1/coach/settings",
        headers=keyed(headers),
        json={"homeArea": city, "offersCoaching": coaching, "offersHitting": hitting},
    )
    assert updated.status_code == 200, updated.text[:200]
    visible = await api.patch("/v1/me/account", headers=keyed(headers), json={"findVisibility": "everyone"})
    assert visible.status_code == 200, visible.text[:200]
    return teacher, headers


async def filters_world(api: httpx.AsyncClient) -> dict:
    vera, vera_headers = await plain(api, "Vera Viewer", "Palo Alto", None)
    alex, alex_headers = await provider(api, "Alex Coach", "Fremont", True, False)
    sam, _ = await provider(api, "Sam Hitter", "San Jose", False, True)
    kim, _ = await provider(api, "Kim Both", "Oakland", True, True)
    pat, pat_headers = await plain(api, "Pat Low", "Fremont", 3)
    quinn, quinn_headers = await plain(api, "Quinn High", "San Jose", 4.5)
    rae, rae_headers = await plain(api, "Rae Utr", "Oakland", None)
    await db.db.query("UPDATE players SET utr_singles = 8 WHERE user_id = $1", [rae["userId"]])
    return {
        "vera": vera,
        "vera_headers": vera_headers,
        "alex": alex,
        "alex_headers": alex_headers,
        "sam": sam,
        "kim": kim,
        "pat": pat,
        "pat_headers": pat_headers,
        "quinn": quinn,
        "quinn_headers": quinn_headers,
        "rae": rae,
        "rae_headers": rae_headers,
    }


async def test_search_filters_by_role(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await filters_world(api)
    assert sorted(await names(api, w["vera_headers"], role="coach")) == ["Alex Coach", "Kim Both"]
    assert sorted(await names(api, w["vera_headers"], role="hitter")) == ["Kim Both", "Sam Hitter"]
    assert sorted(await names(api, w["vera_headers"], role="player")) == ["Pat Low", "Quinn High", "Rae Utr", "Vera Viewer"]
    kim = (await search(api, w["vera_headers"], "Kim", role="coach"))["results"][0]
    assert kim["role"] == "both" and kim["roleLabel"] == "Coach · Paid hitter"


async def test_search_filters_by_level(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await filters_world(api)
    assert await names(api, w["vera_headers"], level="low") == ["Pat Low"]
    assert await names(api, w["vera_headers"], level="high") == ["Quinn High"]
    assert "Rae Utr" in await names(api, w["vera_headers"], role="player")
    rae_player = await player_id(w["rae"]["userId"])
    rated = await api.patch(f"/v1/players/{rae_player}", headers=keyed(w["rae_headers"]), json={"ntrp": 3.5})
    assert rated.status_code == 200, rated.text[:200]
    assert sorted(await names(api, w["vera_headers"], level="low")) == ["Pat Low", "Rae Utr"]
    rated = await api.patch(f"/v1/players/{rae_player}", headers=keyed(w["rae_headers"]), json={"ntrp": 4})
    assert rated.status_code == 200, rated.text[:200]
    assert sorted(await names(api, w["vera_headers"], level="high")) == ["Quinn High", "Rae Utr"]


async def test_search_shows_viewer_unless_level_rules_out(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await filters_world(api)
    assert "Vera Viewer" in await names(api, w["vera_headers"])
    rated = await api.patch(f"/v1/players/{await player_id(w['vera']['userId'])}", headers=keyed(w["vera_headers"]), json={"ntrp": 2})
    assert rated.status_code == 200, rated.text[:200]
    assert "Vera Viewer" in await names(api, w["vera_headers"], level="low")
    assert "Vera Viewer" not in await names(api, w["vera_headers"], level="high")


async def test_search_filters_by_area(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await filters_world(api)
    assert sorted(await names(api, w["vera_headers"], area="fremont")) == ["Alex Coach", "Pat Low"]
    assert sorted(await names(api, w["vera_headers"], area="San Jose")) == ["Quinn High", "Sam Hitter"]
    assert await names(api, w["vera_headers"], area="Oakland", role="player") == ["Rae Utr"]
    assert await names(api, w["vera_headers"], area="Nowhere") == []


async def test_search_radius_from_viewer_city(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await filters_world(api)
    near = await search(api, w["vera_headers"], nearMiles=20)
    assert near["nearApplied"] is True and near["nearCity"] == "Palo Alto"
    assert sorted(r["name"] for r in near["results"]) == ["Alex Coach", "Pat Low", "Quinn High", "Sam Hitter", "Vera Viewer"]
    close = await search(api, w["vera_headers"], nearMiles=5)
    assert [r["name"] for r in close["results"]] == ["Vera Viewer"]
    assert "nearApplied" not in (await search(api, w["vera_headers"]))
    assert "nearCity" not in (await search(api, w["vera_headers"]))


async def test_search_no_radius_for_unknown_city(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await filters_world(api)
    moved = await api.patch("/v1/me/account", headers=keyed(w["vera_headers"]), json={"city": "Atlantis"})
    assert moved.status_code == 200, moved.text[:200]
    unknown = await search(api, w["vera_headers"], nearMiles=20)
    assert unknown["nearApplied"] is False and unknown["nearCity"] is None
    assert len(unknown["results"]) == 7
    await db.db.query("UPDATE users SET city = NULL WHERE id = $1", [w["vera"]["userId"]])
    cleared = await search(api, w["vera_headers"], nearMiles=20)
    assert cleared["nearApplied"] is False and cleared["nearCity"] is None


async def test_search_filters_apply_before_limit(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await filters_world(api)
    for i in range(24):
        suffix = "".join(chr(97 + int(d)) for d in str(i))
        await plain(api, f"Aaron {chr(97 + (i % 26))}{suffix}", "San Mateo", 2)
    assert len((await search(api, w["vera_headers"]))["results"]) == 20
    assert await names(api, w["vera_headers"], level="high") == ["Quinn High"]
    assert "Sam Hitter" in await names(api, w["vera_headers"], role="hitter")
    assert len((await search(api, w["vera_headers"], limit=30))["results"]) == 30
    too_many = await api.post("/v1/people/search", headers=w["vera_headers"], json={"query": "", "limit": 51})
    assert too_many.status_code == 422, too_many.text[:200]


async def test_search_blocks_and_visibility_win_over_filters(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await filters_world(api)
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [w["quinn"]["userId"], w["vera"]["userId"]])
    hidden = await api.patch("/v1/me/account", headers=keyed(w["pat_headers"]), json={"findVisibility": "none"})
    assert hidden.status_code == 200, hidden.text[:200]
    assert await names(api, w["vera_headers"], level="high") == []
    assert await names(api, w["vera_headers"], level="low") == []
    assert await names(api, w["vera_headers"], area="Fremont") == ["Alex Coach"]


async def test_search_adult_only_drops_kids(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await filters_world(api)
    _, dave_headers = await player("Dave Kim")
    visible = await api.patch("/v1/me/account", headers=keyed(dave_headers), json={"findVisibility": "everyone"})
    assert visible.status_code == 200, visible.text[:200]
    kid = await api.post(
        "/v1/players",
        headers=keyed(dave_headers),
        json={"displayName": "Mia Kim", "birthDate": "2014-03-03", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert kid.status_code == 201, kid.text[:300]
    mia_id = kid.json()["id"]
    legacy = await search(api, w["alex_headers"], "Kim")
    [dave_row] = [r for r in legacy["results"] if r["name"] == "Dave Kim"]
    assert dave_row["kids"] == []
    await db.db.query(
        "INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking') ON CONFLICT DO NOTHING",
        [w["alex"]["providerId"], mia_id],
    )
    with_student = await search(api, w["alex_headers"], "Kim")
    [dave_row] = [r for r in with_student["results"] if r["name"] == "Dave Kim"]
    assert len(dave_row["kids"]) == 1
    adult = await search(api, w["alex_headers"], "Kim", adultOnly=True)
    [dave_adult] = [r for r in adult["results"] if r["name"] == "Dave Kim"]
    assert dave_adult["kids"] == []
    whole = await search(api, w["alex_headers"], "", adultOnly=True)
    assert "Mia" not in json.dumps(whole)
    assert await names(api, w["alex_headers"], "Mia", adultOnly=True) == []
    assert await names(api, w["vera_headers"], "Mia", adultOnly=True) == []
