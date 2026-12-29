import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import book, coach, player
from tests.stories.test_connection_requests import findable


async def search_names(api: httpx.AsyncClient, headers: dict, query: str) -> list[str]:
    found = await api.post("/v1/people/search", headers=headers, json={"query": query})
    assert found.status_code == 200, found.text[:200]
    return [r["name"] for r in found.json()["results"]]


async def test_username_searchable_and_shown_everywhere(api: httpx.AsyncClient, database: db.Db) -> None:
    (maya, maya_headers), (_dana, dana_headers) = await findable(api, "Maya Chen"), await findable(api, "Dana Cruz")
    renamed = await api.patch("/v1/me/account", headers=keyed(maya_headers), json={"username": "acehitter"})
    assert renamed.status_code == 200, renamed.text[:200]
    found = await api.post("/v1/people/search", headers=dana_headers, json={"query": "@ace"})
    assert [(r["name"], r["username"]) for r in found.json()["results"]] == [("Maya Chen", "acehitter")]
    assert await search_names(api, dana_headers, "hitter") == ["Maya Chen"]
    assert await search_names(api, dana_headers, "@hitter") == []
    asked = await api.post("/v1/connection-requests", headers=keyed(dana_headers), json={"userId": maya["userId"]})
    request_id = asked.json()["requestId"]
    maya_list = await api.get("/v1/connection-requests", headers=maya_headers)
    assert maya_list.json()["incoming"][0]["person"]["name"] == "Dana Cruz"
    assert maya_list.json()["incoming"][0]["person"]["username"] == "danacruz"
    dana_list = await api.get("/v1/connection-requests", headers=dana_headers)
    assert dana_list.json()["outgoing"][0]["person"]["username"] == "acehitter"
    accepted = await api.post(f"/v1/connection-requests/{request_id}/accept", headers=keyed(maya_headers))
    thread_id = accepted.json()["threadId"]
    sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=keyed(maya_headers), json={"body": "Hi"})
    assert sent.status_code == 201, sent.text[:200]
    threads = await api.get("/v1/threads", headers=dana_headers)
    assert threads.json()["items"][0]["title"] == "Maya Chen"
    assert threads.json()["items"][0]["username"] == "acehitter"
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=dana_headers)
    assert read.json()["messages"][-1]["senderName"] == "Maya Chen"
    assert read.json()["messages"][-1]["senderUsername"] == "acehitter"
    members = await api.get(f"/v1/threads/{thread_id}/members", headers=dana_headers)
    assert sorted(m["username"] for m in members.json()["members"]) == ["acehitter", "danacruz"]
    contacts = await api.get("/v1/threads/contacts", headers=dana_headers)
    assert contacts.json()["others"] == [
        {
            "label": "Maya Chen",
            "username": "acehitter",
            "target": {"userId": maya["userId"]},
            "area": None,
            "ntrp": None,
            "utr": None,
            "roleLabel": "Player",
            "junior": False,
        }
    ]
    searched = await api.post("/v1/threads/search", headers=dana_headers, json={"q": "@ace"})
    assert [t["id"] for t in searched.json()["threads"]] == [thread_id]


async def test_username_hidden_in_groups_until_show_name(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    group = await world.lesson(teacher, title="Clinic", capacity=6)
    (maya, maya_headers), (dana, dana_headers) = await player("Maya Chen"), await player("Dana Cruz")
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await book(api, maya, row["id"])
    await book(api, dana, row["id"])
    started = await api.post("/v1/threads", headers=keyed(teacher_headers), json={"offeringId": group["offering"]["id"]})
    assert started.status_code == 201, started.text[:300]
    thread_id = started.json()["threadId"]
    sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=keyed(maya_headers), json={"body": "Hi all"})
    assert sent.status_code == 201, sent.text[:200]
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=dana_headers)
    assert read.json()["messages"][-1]["senderUsername"] is None
    members = await api.get(f"/v1/threads/{thread_id}/members", headers=dana_headers)
    assert "mayachen" not in members.text
    details = await api.get(f"/v1/threads/{thread_id}/details", headers=dana_headers)
    assert details.status_code == 200, details.text[:200]
    coach_read = await api.get(f"/v1/threads/{thread_id}/messages", headers=teacher_headers)
    assert coach_read.json()["messages"][-1]["senderUsername"] == "mayachen"
    shown = await api.put(f"/v1/threads/{thread_id}/show-name", headers=maya_headers, json={"show": True})
    assert shown.status_code == 200, shown.text[:200]
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=dana_headers)
    assert read.json()["messages"][-1]["senderName"] == "Maya Chen"
    assert read.json()["messages"][-1]["senderUsername"] == "mayachen"
    details = await api.get(f"/v1/threads/{thread_id}/details", headers=dana_headers)
    assert details.status_code == 200, details.text[:200]


async def test_username_in_lesson_for_list_and_client_list(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    group = await world.lesson(teacher, capacity=4)
    (maya, maya_headers) = await player("Maya Chen")
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await book(api, maya, row["id"])
    contacts = await api.get("/v1/threads/contacts", headers=teacher_headers)
    assert contacts.json()["students"] == [
        {
            "label": "Maya Chen",
            "username": "mayachen",
            "target": {"playerId": maya["playerId"]},
            "area": None,
            "ntrp": None,
            "utr": None,
            "roleLabel": "Player",
            "junior": False,
        }
    ]
    searched = await api.post("/v1/coach/clients/search", headers=teacher_headers, json={"search": "@mayach"})
    assert [(c["playerName"], c["contactUsername"]) for c in searched.json()["items"]] == [("Maya Chen", "mayachen")]
    page = await api.get(f"/v1/coach/clients/{maya['playerId']}", headers=teacher_headers)
    assert page.json()["contactName"] == "Maya Chen"
    assert page.json()["contactUsername"] == "mayachen"
    maya_contacts = await api.get("/v1/threads/contacts", headers=maya_headers)
    assert maya_contacts.json()["coaches"] == [
        {
            "label": "Alex Rivera",
            "username": "alexrivera",
            "target": {"providerId": teacher["providerId"]},
            "area": None,
            "ntrp": None,
            "utr": None,
            "roleLabel": "Coach",
            "junior": False,
        }
    ]


async def test_rename_from_me_shows_everywhere_live(api: httpx.AsyncClient, database: db.Db) -> None:
    (_maya, maya_headers), (_d, dana_headers) = await findable(api, "Maya Chen"), await findable(api, "Dana Cruz")
    renamed = await api.patch("/v1/me/account", headers=keyed(maya_headers), json={"displayName": "Maya Lin"})
    assert renamed.status_code == 200, renamed.text[:200]
    account = await api.get("/v1/me/account", headers=maya_headers)
    assert account.json()["displayName"] == "Maya Lin"
    page = await api.get("/v1/me", headers=maya_headers)
    assert page.json()["groups"][0]["rows"][0]["title"] == "Maya Lin"
    assert await search_names(api, dana_headers, "Maya") == ["Maya Lin"]
    assert account.json()["username"] == "mayachen"


async def test_players_near_you_lists_own_city_first(api: httpx.AsyncClient, database: db.Db) -> None:
    for name, city in [
        ("Dan Far", "Santa Rosa"),
        ("Ann Same", "palo alto"),
        ("Eve Unknown", "Smallville"),
        ("Fay None", None),
        ("Cara Near", "San Jose, CA"),
        ("Ben Next", "Mountain View"),
    ]:
        _person, headers = await player(name)
        body = {"findVisibility": "everyone"}
        if city is not None:
            body["city"] = city
        updated = await api.patch("/v1/me/account", headers=keyed(headers), json=body)
        assert updated.status_code == 200, updated.text[:200]
    _zed, zed_headers = await coach("Zed Coach")
    home = await api.patch("/v1/coach/settings", headers=keyed(zed_headers), json={"homeArea": "Cupertino"})
    assert home.status_code == 200, home.text[:200]
    _maya, maya_headers = await player("Maya")
    city = await api.patch("/v1/me/account", headers=keyed(maya_headers), json={"city": "Palo Alto, CA"})
    assert city.status_code == 200, city.text[:200]
    assert await search_names(api, maya_headers, "") == [
        "Ann Same",
        "Maya",
        "Ben Next",
        "Zed Coach",
        "Cara Near",
        "Dan Far",
        "Eve Unknown",
        "Fay None",
    ]
    assert await search_names(api, maya_headers, "a") == []
    assert await search_names(api, maya_headers, "Dan") == ["Dan Far"]
    moved = await api.patch("/v1/me/account", headers=keyed(maya_headers), json={"city": "Smallville"})
    assert moved.status_code == 200, moved.text[:200]
    assert await search_names(api, maya_headers, "") == [
        "Eve Unknown",
        "Maya",
        "Ann Same",
        "Ben Next",
        "Cara Near",
        "Dan Far",
        "Fay None",
        "Zed Coach",
    ]
    cleared = await api.patch("/v1/me/account", headers=keyed(maya_headers), json={"city": None})
    assert cleared.status_code == 200, cleared.text[:200]
    assert await search_names(api, maya_headers, "") == [
        "Ann Same",
        "Ben Next",
        "Cara Near",
        "Dan Far",
        "Eve Unknown",
        "Fay None",
        "Maya",
        "Zed Coach",
    ]


async def test_rating_lines_show_ntrp_with_one_decimal(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Rating Coach")
    group = await world.lesson(teacher, title="Rating Clinic", capacity=4)
    maya, maya_headers = await player("Maya Rating")
    leveled = await api.put("/v1/me/level", headers=maya_headers, json={"playsTennis": True, "level": {"ntrp": 3}})
    assert leveled.status_code == 200, leveled.text[:300]
    me = await api.get("/v1/me", headers=maya_headers)
    assert me.status_code == 200, me.text[:200]
    assert me.json()["groups"][0]["rows"][0]["detail"] == "NTRP 3.0"
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await book(api, maya, row["id"])
    clients = await api.get("/v1/coach/clients", headers=teacher_headers)
    assert clients.status_code == 200, clients.text[:200]
    [client] = clients.json()["items"]
    assert client["ratingText"] == "NTRP 3.0"
    assert (client["ntrp"], client["utr"], client["roleLabel"]) == (3, None, "Player")
    person = await api.get(f"/v1/people/{maya['userId']}", headers=teacher_headers)
    assert person.json()["ratingText"] == "NTRP 3.0"
    releveled = await api.put("/v1/me/level", headers=maya_headers, json={"playsTennis": True, "level": {"ntrp": None, "utrSingles": 4.5, "wtn": 22}})
    assert releveled.status_code == 200, releveled.text[:300]
    me = await api.get("/v1/me", headers=maya_headers)
    assert me.json()["groups"][0]["rows"][0]["detail"] == "UTR 4.5 · WTN 22"
    person = await api.get(f"/v1/people/{maya['userId']}", headers=teacher_headers)
    assert person.json()["ratingText"] == "UTR 4.5"
