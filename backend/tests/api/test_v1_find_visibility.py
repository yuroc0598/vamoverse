import httpx

from app.core import db
from app.domains.connections.service.connections import accept_request, request_connection
from tests import world
from tests.api.people import on_the_phone


async def _connected(a: dict, b: dict) -> None:
    asked = await request_connection(db.db, a, b["userId"], None)
    await accept_request(db.db, b, asked["requestId"])


async def _names(api: httpx.AsyncClient, phone: dict[str, str], query: str) -> list[str]:
    found = (await api.post("/v1/people/search", headers=phone, json={"query": query})).json()
    return [r["name"] for r in found["results"]]


async def test_choice_leaves_switches_alone(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Chen")
    phone = await on_the_phone(maya)
    await api.patch("/v1/me/privacy", headers=phone, json={"findByName": "none", "findByPhone": "connections"})
    changed = await api.patch("/v1/me/account", headers=phone, json={"findVisibility": "connections"})
    assert changed.status_code == 200, changed.text[:300]
    assert (await api.get("/v1/me/account", headers=phone)).json()["findVisibility"] == "connections"
    privacy = (await api.get("/v1/me/privacy", headers=phone)).json()
    assert (privacy["findByName"], privacy["findByPhone"]) == ("none", "connections")


async def test_connections_choice_shows_only_connected(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Flores")
    alex = await world.player("Alex Rivera")
    priya = await world.player("Priya Nair")
    await _connected(alex, maya)
    maya_phone, alex_phone, priya_phone = await on_the_phone(maya), await on_the_phone(alex), await on_the_phone(priya)
    await api.patch("/v1/me/account", headers=maya_phone, json={"findVisibility": "connections"})
    assert await _names(api, priya_phone, "Maya Flores") == []
    assert await _names(api, alex_phone, "Maya Flores") == ["Maya Flores"]


async def test_no_one_hides_from_find_but_keeps_new_message(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Soto")
    alex = await world.player("Alex Kim")
    priya = await world.player("Priya Shah")
    await _connected(alex, maya)
    maya_phone, alex_phone, priya_phone = await on_the_phone(maya), await on_the_phone(alex), await on_the_phone(priya)
    await api.patch("/v1/me/account", headers=maya_phone, json={"findVisibility": "none"})
    assert await _names(api, priya_phone, "Maya Soto") == []
    assert await _names(api, alex_phone, "Maya Soto") == []
    contacts = (await api.get("/v1/threads/contacts", headers=alex_phone)).json()
    assert any(c["label"] == "Maya Soto" for c in contacts["others"])


async def test_name_switch_stricter_than_everyone(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Patel")
    priya = await world.player("Priya Rao")
    maya_phone, priya_phone = await on_the_phone(maya), await on_the_phone(priya)
    [row] = await db.db.query("SELECT username FROM users WHERE id = $1", [maya["userId"]])
    assert row["username"]
    await api.patch("/v1/me/privacy", headers=maya_phone, json={"findByName": "none"})
    assert await _names(api, priya_phone, "Maya Patel") == []
    assert await _names(api, priya_phone, row["username"]) == ["Maya Patel"]


async def test_phone_switch_gates_full_number(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Iqbal")
    priya = await world.player("Priya Khan")
    maya_phone, priya_phone = await on_the_phone(maya), await on_the_phone(priya)
    [row] = await db.db.query("SELECT phone FROM users WHERE id = $1", [maya["userId"]])
    assert row["phone"]
    assert await _names(api, priya_phone, row["phone"]) == ["Maya Iqbal"]
    await api.patch("/v1/me/privacy", headers=maya_phone, json={"findByPhone": "none"})
    assert await _names(api, priya_phone, row["phone"]) == []


async def test_off_switch_survives_choice_change(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Das")
    priya = await world.player("Priya Menon")
    maya_phone, priya_phone = await on_the_phone(maya), await on_the_phone(priya)
    await api.patch("/v1/me/privacy", headers=maya_phone, json={"findByName": "none"})
    await api.patch("/v1/me/account", headers=maya_phone, json={"findVisibility": "everyone"})
    assert await _names(api, priya_phone, "Maya Das") == []


async def test_new_message_purpose_known_bypass_and_phone_gate(database: db.Db) -> None:
    from app.domains.find.service.people_search import search_for_people

    maya = await world.player("Maya Rao")
    alex = await world.player("Alex Das")
    priya = await world.player("Priya Sen")
    await _connected(alex, maya)
    [phone_row] = await db.db.query("SELECT phone FROM users WHERE id = $1", [maya["userId"]])
    await db.db.query("UPDATE users SET find_visibility = 'none' WHERE id = $1", [maya["userId"]])
    known_hit = await search_for_people(db.db, alex, "Maya Rao", "new_message", None, {})
    assert [r["name"] for r in known_hit["results"]] == ["Maya Rao"]
    assert (await search_for_people(db.db, priya, "Maya Rao", "new_message", None, {}))["results"] == []
    assert [r["name"] for r in (await search_for_people(db.db, alex, "Maya Rao", "lesson_pick", None, {}))["results"]] == ["Maya Rao"]
    await db.db.query("UPDATE users SET find_visibility = 'everyone', find_by_phone = 'none' WHERE id = $1", [maya["userId"]])
    assert (await search_for_people(db.db, alex, phone_row["phone"], "new_message", None, {}))["results"] == []
    await db.db.query("UPDATE users SET find_by_phone = 'everyone' WHERE id = $1", [maya["userId"]])
    assert [r["name"] for r in (await search_for_people(db.db, alex, phone_row["phone"], "new_message", None, {}))["results"]] == ["Maya Rao"]


async def test_profile_opens_hidden_shared_and_blocked(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.chat.service.sending import send_message
    from app.domains.chat.service.threads import direct_thread

    maya = await world.player("Maya Share")
    dave = await world.player("Dave Share")
    noah = await world.junior(dave, "Noah Share", 2016)
    teacher = await world.coach("Alex Share")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    maya_phone, dave_phone, coach_phone = await on_the_phone(maya), await on_the_phone(dave), await on_the_phone(teacher)
    await api.patch("/v1/me/account", headers=maya_phone, json={"findVisibility": "none"})
    hidden = await api.get(f"/v1/people/{maya['userId']}", headers=dave_phone)
    assert hidden.status_code == 200, hidden.text[:200]
    lesson = await world.lesson(teacher, title="Shared", kind="group", audience="all", capacity=8)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    [dave_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [dave["userId"]])
    await world.booked(dave, session["id"], playerIds=[dave_player["id"]], method="cash")
    await world.booked(dave, session["id"], playerIds=[noah["id"]], method="cash")
    [contact] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    thread_id = await direct_thread(db.db, teacher["providerId"], dave["userId"])
    await send_message(db.db, teacher, thread_id, "", rich={"contact": {"playerId": contact["id"]}})
    shared = await api.get(f"/v1/people/{maya['userId']}", headers=dave_phone)
    assert shared.status_code == 200, shared.text[:200]
    coached = await api.get(f"/v1/people/{dave['userId']}", headers=coach_phone)
    assert coached.status_code == 200, coached.text[:200]
    assert coached.json()["children"] is not None and "Noah" in [c["name"] for c in coached.json()["children"]]
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [dave["userId"], maya["userId"]])
    silenced = await api.get(f"/v1/people/{maya['userId']}", headers=dave_phone)
    assert silenced.status_code == 200, silenced.text[:200]
    assert silenced.json()["blocked"] != "none"
    await db.db.query("DELETE FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2", [dave["userId"], maya["userId"]])
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], dave["userId"]])
    cut = await api.get(f"/v1/people/{dave['userId']}", headers=coach_phone)
    assert cut.status_code == 200, cut.text[:200]
    assert cut.json()["blocked"] != "none"
    assert cut.json()["invite"] is None and cut.json()["children"] is None
    await db.db.query("DELETE FROM provider_blocks WHERE provider_id = $1 AND user_id = $2", [teacher["providerId"], dave["userId"]])
    restored = await api.get(f"/v1/people/{dave['userId']}", headers=coach_phone)
    assert restored.status_code == 200 and restored.json()["children"] is not None
    kid = await world.player("Kid Share")
    await db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [kid["userId"]])
    assert (await api.get(f"/v1/people/{kid['userId']}", headers=dave_phone)).status_code == 404
