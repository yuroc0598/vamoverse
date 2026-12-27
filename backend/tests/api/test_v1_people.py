from uuid import uuid4

import httpx

from app.core import db
from app.domains.connections.service.connections import block_request, request_connection
from tests import world
from tests.api.people import on_the_phone

PLAYERS = "/v1/players"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def test_a_guardian_keeps_juniors(api: httpx.AsyncClient) -> None:
    guardian = await on_the_phone(await world.player("Gus Parent"))
    key = uuid4().hex
    body = {"displayName": " Kid ", "birthYear": 2015, "guardianConsent": True}
    added = await api.post(PLAYERS, headers={**guardian, "Idempotency-Key": key}, json=body)
    assert added.status_code == 201
    junior = added.json()["id"]
    same = await api.post(PLAYERS, headers={**guardian, "Idempotency-Key": key}, json=body)
    assert same.json()["id"] == junior
    listed = (await api.get(PLAYERS, headers=guardian)).json()["items"]
    assert junior in [player["id"] for player in listed]
    changed = (await api.patch(f"{PLAYERS}/{junior}", headers=guardian, json={"ntrp": 2.5})).json()
    assert changed["ntrp"] == 2.5
    me = (await api.get("/v1/me", headers=guardian)).json()
    family = next(group for group in me["groups"] if group["key"] == "family")
    assert any("Kid" in row["title"] for row in family["rows"])
    assert (await api.delete(f"{PLAYERS}/{junior}", headers=guardian)).status_code == 204
    assert junior not in [player["id"] for player in (await api.get(PLAYERS, headers=guardian)).json()["items"]]


async def test_me_and_privacy(api: httpx.AsyncClient) -> None:
    player = await on_the_phone(await world.player("Ivy Me"))
    me = (await api.get("/v1/me", headers=player)).json()
    profile = next(group for group in me["groups"] if group["key"] == "you")
    assert profile["rows"][0]["title"] == "Ivy Me"
    privacy = (await api.get("/v1/me/privacy", headers=player)).json()
    assert privacy["findByName"] in ("everyone", "connections", "none")
    changed = (await api.patch("/v1/me/privacy", headers=player, json={"findByName": "everyone"})).json()
    assert changed["findByName"] == "everyone"
    assert (await api.get("/v1/me/privacy", headers=player)).json()["findByName"] == "everyone"
    prefs = (await api.get("/v1/me/notification-preferences", headers=player)).json()
    assert prefs["messages"] is True
    changed_prefs = (await api.patch("/v1/me/notification-preferences", headers=player, json={"messages": False})).json()
    assert changed_prefs["messages"] is False


async def test_people_search_and_profile(api: httpx.AsyncClient) -> None:
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    await world.player("Nina Shown")
    found = (await api.post("/v1/people/search", headers=seeker, json={"query": "Nina Shown"})).json()
    assert found["results"] and found["phone"] is None
    person = (await api.get(f"/v1/people/{found['results'][0]['userId']}", headers=seeker)).json()
    assert person["name"] == "Nina Shown"


async def test_find_lists_are_public(api: httpx.AsyncClient) -> None:
    searched = (await api.get("/v1/search", params={"q": "tennis"})).json()
    assert sorted(searched) == ["level", "nextCursor", "people", "sessions", "yourCoaches"]
    assert sorted((await api.get("/v1/coaches")).json()) == ["items", "nextCursor"]
    assert sorted((await api.get("/v1/sessions")).json()) == ["items", "nextCursor"]
    assert (await api.get("/v1/players")).status_code == 401
    assert (await api.get("/v1/me")).status_code == 401


async def test_devices_register_and_unregister(api: httpx.AsyncClient) -> None:
    player = await on_the_phone(await world.player("Dev Owner"))
    token = "ab" * 32
    registered = await api.post("/v1/devices", headers=_new(player), json={"token": token, "environment": "sandbox"})
    assert registered.status_code == 201
    assert (registered.json()["registered"], registered.json()["signOutProof"] is not None) == (True, True)
    removed = await api.post("/v1/devices/unregister", headers=_new(player), json={"token": token})
    assert removed.json() == {"removed": True}
    assert (await api.post("/v1/devices/unregister", headers=_new(player), json={"token": token})).json() == {"removed": False}


async def test_support_and_capabilities(api: httpx.AsyncClient) -> None:
    player = await on_the_phone(await world.player("Hal Help"))
    sent = await api.post("/v1/support/messages", headers=_new(player), json={"message": " The app crashed. "})
    assert sent.status_code == 201
    assert sent.json()["id"].startswith("spm_")
    capabilities = (await api.get("/v1/app/capabilities", headers=player)).json()
    assert sorted(capabilities) == ["connector", "eventDetails", "privacy", "reportV3"]


async def test_notifications_list_and_read(api: httpx.AsyncClient) -> None:
    player = await on_the_phone(await world.player("Ned Notice"))
    listed = (await api.get("/v1/notifications", headers=player)).json()
    assert sorted(listed) == ["items", "nextCursor", "unread"]
    assert (await api.post("/v1/notifications/read", headers=_new(player))).status_code == 204


PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="


async def test_photos_mine_and_junior(api: httpx.AsyncClient) -> None:
    guardian = await on_the_phone(await world.player("Pam Photo"))
    mine = await api.put("/v1/me/photo", headers=guardian, json={"image": PNG})
    assert mine.json()["photoUrl"] is not None
    assert (await api.delete("/v1/me/photo", headers=guardian)).json() == {"photoUrl": None}
    junior = (await api.post(PLAYERS, headers=_new(guardian), json={"displayName": "Snap", "birthYear": 2016, "guardianConsent": True})).json()["id"]
    kid = await api.put(f"/v1/players/{junior}/photo", headers=guardian, json={"image": PNG})
    assert kid.json()["photoUrl"] is not None
    assert (await api.delete(f"/v1/players/{junior}/photo", headers=guardian)).json() == {"photoUrl": None}


async def test_onboarding_finishes_signup(api: httpx.AsyncClient) -> None:
    from app.core import db
    from app.domains.accounts.service.accounts import ensure_actor, load_actor

    made = await ensure_actor(db.db, {"id": "usr_fresh1", "email": "fresh1@example.com", "name": "Fay Fresh"})
    await db.db.query("UPDATE users SET phone = '+14155550001', phone_verified_at = now() WHERE id = $1", [made["userId"]])
    fresh = await load_actor(db.db, made["userId"])
    assert fresh is not None
    phone = await on_the_phone(fresh)
    done = await api.post(
        "/v1/me/onboarding",
        headers=_new(phone),
        json={"displayName": "Fay Fresh", "adult": True, "playsTennis": True, "level": {"ntrp": 3.0}},
    )
    assert done.status_code == 200
    assert (done.json()["kids"], done.json()["next"]) == ([], "return")
    again = await api.post(
        "/v1/me/onboarding",
        headers=_new(phone),
        json={"displayName": "Fay Fresh", "adult": True, "playsTennis": False, "booksForKids": False, "offersCoaching": False, "offersHitting": False},
    )
    assert (again.status_code, again.json()["error"]["code"]) == (409, "conflict")


async def test_signup_with_two_children(api: httpx.AsyncClient) -> None:
    from app.core import db
    from app.domains.accounts.service.accounts import ensure_actor, load_actor

    made = await ensure_actor(db.db, {"id": f"usr_fam_{uuid4().hex[:8]}", "email": f"fam-{uuid4().hex[:8]}@example.com", "name": "Fay Family"})
    await db.db.query("UPDATE users SET phone = '+14155550002', phone_verified_at = now(), password_set_at = now() WHERE id = $1", [made["userId"]])
    fresh = await load_actor(db.db, made["userId"])
    assert fresh is not None
    phone = await on_the_phone(fresh)
    done = await api.post(
        "/v1/me/onboarding",
        headers=_new(phone),
        json={
            "displayName": "Fay Family",
            "adult": True,
            "playsTennis": True,
            "level": {"ntrp": 3.0},
            "booksForKids": True,
            "kids": [
                {"name": "Rated Kid", "birthYear": 2014, "guardianConsent": True, "level": {"ntrp": 2.5}},
                {"name": "Small Kid", "birthDate": "2019-04-02", "guardianConsent": True, "level": {"tier": "red_ball"}},
            ],
        },
    )
    assert done.status_code == 200
    assert (len(done.json()["kids"]), done.json()["next"]) == (2, "return")
    relogin = await load_actor(db.db, made["userId"])
    assert relogin is not None
    phone = await on_the_phone(relogin)
    listed = (await api.get(PLAYERS, headers=phone)).json()["items"]
    assert len(listed) == 3
    rated = next(player for player in listed if player["displayName"] == "Rated Kid")
    assert rated["ntrp"] == 2.5
    family = next(group for group in (await api.get("/v1/me", headers=phone)).json()["groups"] if group["key"] == "family")
    assert len([row for row in family["rows"] if row["key"].startswith("kid:")]) == 2


async def test_stranger_sees_family_only_as_allowed(api: httpx.AsyncClient) -> None:
    guardian_actor = await world.player("Gail Guardian")
    guardian = await on_the_phone(guardian_actor)
    junior = (await api.post(PLAYERS, headers=_new(guardian), json={"displayName": "Hidden Kid", "birthYear": 2015, "guardianConsent": True})).json()["id"]
    seeker_actor = await world.player("Sid Stranger")
    seeker = await on_the_phone(seeker_actor)
    found = (await api.post("/v1/people/search", headers=seeker, json={"query": "Gail Guardian"})).json()
    assert found["results"] and all(kid["kids"] == [] for kid in found["results"])
    profile_before = await api.get(f"/v1/people/{guardian_actor['userId']}", headers=seeker)
    assert profile_before.status_code == 200
    await api.patch("/v1/me/privacy", headers=guardian, json={"findByName": "none"})
    assert (await api.post("/v1/people/search", headers=seeker, json={"query": "Gail Guardian"})).json()["results"] == []
    still = await api.get(f"/v1/people/{guardian_actor['userId']}", headers=seeker)
    assert still.status_code == 200 and still.json()["name"] == "Gail Guardian"
    await api.patch("/v1/me/privacy", headers=guardian, json={"findByName": "everyone"})
    assert (await api.post("/v1/people/search", headers=seeker, json={"query": "Gail Guardian"})).json()["results"] != []
    asked = await request_connection(db.db, seeker_actor, guardian_actor["userId"], None)
    await block_request(db.db, guardian_actor, asked["requestId"], None)
    assert (await api.get(f"/v1/people/{guardian_actor['userId']}", headers=seeker)).status_code == 200
    assert (await api.get(f"/v1/people/{seeker_actor['userId']}", headers=guardian)).status_code == 200
    assert (await api.delete(f"{PLAYERS}/{junior}", headers=guardian)).status_code == 204


async def test_coach_sees_clients_kids(api: httpx.AsyncClient) -> None:
    from app.core import db
    from app.domains.students.service.joining import add_client

    guardian = await world.player("Kara Kidmom")
    guardian_phone = await on_the_phone(guardian)
    junior = (
        await api.post(PLAYERS, headers=_new(guardian_phone), json={"displayName": "Coach Kid", "birthDate": "2016-05-06", "guardianConsent": True})
    ).json()["id"]
    teacher = await world.coach("Carl Coachman")
    assert teacher["providerId"] is not None
    await add_client(db.db, teacher["providerId"], junior, "join")
    coach = await on_the_phone(teacher)
    found = (await api.post("/v1/people/search", headers=coach, json={"query": "Kara Kidmom"})).json()
    assert found["results"]
    kids = found["results"][0]["kids"]
    assert len(kids) == 1 and kids[0]["name"] == "Coach Kid" and kids[0]["age"] >= 5
    plain = await on_the_phone(await world.player("Paul Plain"))
    seen = (await api.post("/v1/people/search", headers=plain, json={"query": "Kara Kidmom"})).json()
    assert seen["results"] and seen["results"][0]["kids"] == []


async def test_search_and_coach_lists_every_filter(api: httpx.AsyncClient) -> None:
    from tests import world as w

    teacher = await w.coach("Faye Filtercoach")
    await w.lesson(teacher, title="Filter Clinic")
    actor = await w.player("Fred Filter")
    player = await on_the_phone(actor)
    base = {"q": "Filter"}
    assert (await api.get("/v1/search", params=base)).status_code == 200
    filters = [
        {"what": "group"},
        {"what": ["group", "camp"]},
        {"days": [0, 6]},
        {"times": ["morning"]},
        {"audience": "adults"},
        {"matchLevel": "true", "forPlayerId": actor["playerId"]},
        {"matchLevel": "false"},
        {"area": "Springfield"},
        {"maxPriceCents": 10000},
        {"minPriceCents": 0},
        {"dateFrom": w.in_days(1), "dateTo": w.in_days(5)},
        {"timeFromMinutes": 0, "timeToMinutes": 1439},
        {"forPlayerId": actor["playerId"]},
    ]
    for params in filters:
        answer = await api.get("/v1/search", headers=player, params={**base, **params})
        assert (params, answer.status_code) == (params, 200)
        assert sorted(answer.json()) == ["level", "nextCursor", "people", "sessions", "yourCoaches"]
    assert (await api.get("/v1/coaches", params={"type": "coaching", "q": "Filter"})).status_code == 200
    assert (await api.get("/v1/coaches", params={"type": "any", "area": "Springfield"})).status_code == 200
    coaches = (await api.get("/v1/coaches", params={"q": "Faye Filtercoach"})).json()
    assert coaches["items"]
    page = (await api.get(f"/v1/coaches/{coaches['items'][0]['slug']}")).json()
    assert sorted(page) == ["ask", "camps", "classesShown", "courts", "follow", "groups", "openTimes", "packs", "prices", "provider", "roleLabel", "userId"]
    assert (await api.get("/v1/sessions", params={"q": "Filter", "area": "Springfield"})).status_code == 200
    assert (await api.get(f"/v1/coaches/{coaches['items'][0]['slug']}")).status_code == 200


async def test_a_parent_can_look_at_every_opening_and_not_only_at_their_own(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Faye Filtercoach")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    await world.lesson(teacher, title="Kids Clinic", audience="juniors")
    parent = await world.player("Pat Parent")
    kid = await world.junior(parent, "Kim Kid", 2015)
    mine = await on_the_phone(parent)

    async def titles(**asked: str) -> list[str]:
        found = await api.get("/v1/search", headers=mine, params={"matchLevel": "false", **asked})
        assert found.status_code == 200
        return [session["title"] for session in found.json()["sessions"]]

    assert await titles(forPlayerId="none") == ["Kids Clinic"]
    assert await titles(forPlayerId=kid["id"]) == ["Kids Clinic"]
    assert await titles() == []


async def test_coach_client_context(api: httpx.AsyncClient) -> None:
    from app.core import db
    from app.domains.students.service.joining import add_client

    teacher = await world.coach("Cora Context")
    student = await world.player("Stella Student")
    assert teacher["providerId"] is not None
    await add_client(db.db, teacher["providerId"], student["playerId"], "join")
    coach = await on_the_phone(teacher)
    seen = await api.get(f"/v1/coach/client-context/{student['userId']}", headers=coach)
    assert seen.status_code == 200
    assert (seen.json()["client"] or {}).get("playerId") == student["playerId"]
    stranger = await on_the_phone(await world.player("Uma Unrelated"))
    assert (await api.get(f"/v1/coach/client-context/{student['userId']}", headers=stranger)).status_code == 403


async def test_notifications_full_cycle(api: httpx.AsyncClient) -> None:
    from app.core import db

    actor = await world.player("Nora Cycle")
    player = await on_the_phone(actor)
    for key in ("one", "two"):
        await db.db.query(
            "INSERT INTO notifications (id, user_id, kind, title, body, link, dedupe_key) VALUES ($1, $2, 'session.cancelled', $3, 'See you', '/s/1', $4)",
            [f"ntf_{key}-{uuid4().hex[:6]}", actor["userId"], f"Title {key}", f"dedupe-{key}-{uuid4().hex[:6]}"],
        )
    first = (await api.get("/v1/notifications", headers=player, params={"limit": 1})).json()
    assert (first["unread"], len(first["items"]), first["nextCursor"] is not None) == (2, 1, True)
    second = (await api.get("/v1/notifications", headers=player, params={"limit": 1, "cursor": first["nextCursor"]})).json()
    assert (len(second["items"]), second["nextCursor"]) == (1, None)
    assert first["items"][0]["id"] != second["items"][0]["id"]
    assert (await api.post("/v1/notifications/read", headers=_new(player))).status_code == 204
    after = (await api.get("/v1/notifications", headers=player)).json()
    assert after["unread"] == 0 and all(item["readAt"] is not None for item in after["items"])


async def test_phone_registered_twice_and_shared(api: httpx.AsyncClient) -> None:
    first = await on_the_phone(await world.player("Deb Device"))
    second = await on_the_phone(await world.player("Eve Elsewhere"))
    token = "cd" * 32
    assert (await api.post("/v1/devices", headers=_new(first), json={"token": token, "environment": "production"})).status_code == 201
    assert (await api.post("/v1/devices", headers=_new(first), json={"token": token, "environment": "production"})).json()["registered"] is True
    assert (await api.post("/v1/devices", headers=_new(second), json={"token": token, "environment": "production"})).status_code == 201
    assert (await api.post("/v1/devices/unregister", headers=_new(first), json={"token": token})).json() == {"removed": False}
    assert (await api.post("/v1/devices/unregister", headers=_new(second), json={"token": token})).json() == {"removed": True}


async def test_bad_photo_is_refused(api: httpx.AsyncClient) -> None:
    player = await on_the_phone(await world.player("Paul Pixels"))
    assert (await api.put("/v1/me/photo", headers=player, json={"image": "aGVsbG8="})).status_code == 400
