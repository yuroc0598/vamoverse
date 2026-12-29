from uuid import uuid4

import httpx

from app.api.web_session import web_cookie_name
from app.core import db as _db
from app.domains.accounts.service.accounts import ensure_actor, load_actor
from app.domains.accounts.service.chat_boundary import chat_boundary_of
from app.domains.accounts.service.sessions import create_session, session_for_token
from tests import world
from tests.api.people import HERE, on_the_phone, on_this_page, refusal


async def _read(api: httpx.AsyncClient, headers: dict) -> dict:
    seen = await api.get("/v1/me/account", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def _write(api: httpx.AsyncClient, headers: dict, show: object) -> httpx.Response:
    return await api.patch("/v1/me/account", headers=headers, json={"showNameInNewGroups": show})


async def _row(user_id: str) -> dict:
    [row] = await _db.db.query("SELECT show_name_in_new_groups AS show FROM users WHERE id = $1", [user_id])
    return row


async def test_show_name_defaults_false_and_writes_cleanly(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Chen")
    phone = await on_the_phone(person)
    assert (await _read(api, phone))["showNameInNewGroups"] is False
    assert (await _write(api, phone, True)).status_code == 200
    assert (await _read(api, phone))["showNameInNewGroups"] is True
    assert (await _row(person["userId"]))["show"] is True
    assert (await _write(api, phone, False)).status_code == 200
    assert (await _write(api, phone, False)).status_code == 200
    assert (await _read(api, phone))["showNameInNewGroups"] is False


async def test_show_name_combines_and_refuses_non_booleans(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Chen")
    phone = await on_the_phone(person)
    changed = await api.patch("/v1/me/account", headers=phone, json={"findVisibility": "connections", "showNameInNewGroups": True, "notifySms": False})
    assert changed.status_code == 200, changed.text[:200]
    assert (await _read(api, phone))["findVisibility"] == "connections"
    assert (await _read(api, phone))["showNameInNewGroups"] is True
    assert (await _read(api, phone))["notifySms"] is False
    for bad in ("true", 1, None):
        denied = await _write(api, phone, bad)
        assert denied.status_code in (400, 422), denied.text[:200]
    assert (await _read(api, phone))["showNameInNewGroups"] is True


async def test_show_name_fences_match_find(api: httpx.AsyncClient) -> None:
    denied = await _write(api, {}, True)
    assert denied.status_code == 401, denied.text[:200]
    made = await ensure_actor(_db.db, {"id": f"usr_{uuid4().hex[:12]}", "email": f"{uuid4().hex[:8]}@example.com", "name": "Rae Outsider"})
    unverified = await load_actor(_db.db, made["userId"])
    assert unverified is not None
    assert refusal(await _write(api, await on_the_phone(unverified), True)) == (403, "forbidden", "phone_not_verified")
    assert (await _row(made["userId"]))["show"] is False


async def test_enabling_needs_a_confirmed_adult_disabling_always_works(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Chen")
    phone = await on_the_phone(person)
    await _db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [person["userId"]])
    assert refusal(await _write(api, phone, True)) == (403, "forbidden", "setup_required")
    assert (await _row(person["userId"]))["show"] is False
    await _db.db.query("UPDATE users SET adult_confirmed_at = now(), show_name_in_new_groups = true WHERE id = $1", [person["userId"]])
    await _db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [person["userId"]])
    assert (await _write(api, phone, False)).status_code == 200
    assert (await _row(person["userId"]))["show"] is False


async def test_parent_switch_never_touches_the_kid(api: httpx.AsyncClient) -> None:
    parent = await world.player("Dana Cruz")
    phone = await on_the_phone(parent)
    kid = await world.junior(parent, "Leo Cruz", 2014)
    assert await _db.db.query("SELECT 1 FROM users WHERE id = $1", [kid["id"]]) == []
    [before] = await _db.db.query("SELECT * FROM players WHERE id = $1", [kid["id"]])
    assert (await _write(api, phone, True)).status_code == 200
    [after] = await _db.db.query("SELECT * FROM players WHERE id = $1", [kid["id"]])
    assert after == before
    assert (await _read(api, phone))["showNameInNewGroups"] is True


async def _web(actor: dict) -> tuple[str, dict]:
    made = await create_session(_db.db, actor["userId"], "web")
    session = await session_for_token(_db.db, made["token"])
    assert session is not None
    return chat_boundary_of(session["id"]), {"cookie": f"{web_cookie_name()}={made['token']}", "origin": HERE}


async def test_account_read_and_write_honor_the_page_session(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Chen")
    boundary, headers = await _web(person)
    assert (await api.get("/v1/me/account", headers={**headers, "X-Page-Session": boundary})).status_code == 200
    assert refusal(await api.get("/v1/me/account", headers={**headers, "X-Page-Session": "stale"})) == (
        401,
        "unauthorized",
        "session_changed",
    )
    other = await world.player("Sam Okafor")
    other_boundary, _ = await _web(other)
    denied = await api.patch("/v1/me/account", headers={**headers, "X-Page-Session": other_boundary}, json={"showNameInNewGroups": True})
    assert refusal(denied) == (401, "unauthorized", "session_changed")
    assert (await _row(person["userId"]))["show"] is False
    assert (await _row(other["userId"]))["show"] is False
    done = await api.patch("/v1/me/account", headers={**headers, "X-Page-Session": boundary}, json={"showNameInNewGroups": True})
    assert done.status_code == 200, done.text[:200]
    assert (await _row(person["userId"]))["show"] is True


async def test_bearer_ignores_a_stray_boundary(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Chen")
    phone = await on_the_phone(person)
    assert (await api.get("/v1/me/account", headers={**phone, "X-Page-Session": "anything"})).status_code == 200
    assert (await _write(api, {**phone, "X-Page-Session": "anything"}, True)).status_code == 200


async def test_per_group_override_survives_later_pref_changes(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    maya_phone = await on_the_phone(maya)
    for headers in (maya_phone, await on_the_phone(sam)):
        made = await api.post("/v1/bookings", headers=headers, json={"sessionId": session["id"]})
        assert made.status_code == 201, made.text[:200]
    [thread] = [t for t in (await api.get("/v1/threads", headers=maya_phone)).json()["items"] if t["kind"] == "offering"]
    override = await api.put(f"/v1/threads/{thread['id']}/show-name", headers=maya_phone, json={"show": True})
    assert override.status_code == 200, override.text[:200]
    assert (await api.patch("/v1/me/account", headers=maya_phone, json={"showNameInNewGroups": False})).status_code == 200
    members = await api.get(f"/v1/threads/{thread['id']}/members", headers=await on_this_page(sam))
    assert members.status_code == 200, members.text[:200]
    mine = next(row for row in members.json()["members"] if not row["me"] and not row["coach"])
    assert mine["label"] == "Maya Chen"
    assert mine["shownAs"] == "real"
