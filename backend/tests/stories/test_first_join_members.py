import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, on_this_page
from tests.stories.conftest import keyed


async def _group() -> tuple[dict, str, str]:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    return teacher, session["id"], offering["offering"]["id"]


async def _threads(api: httpx.AsyncClient, headers: dict) -> list:
    seen = await api.get("/v1/threads", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["items"]


async def _members(api: httpx.AsyncClient, headers: dict, thread_id: str) -> dict:
    seen = await api.get(f"/v1/threads/{thread_id}/members", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def test_join_time_choice_survives_later_pref_change(api: httpx.AsyncClient) -> None:
    _, session_id, _ = await _group()
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    maya_phone = await on_the_phone(maya)
    assert (await api.patch("/v1/me/account", headers=maya_phone, json={"showNameInNewGroups": True})).status_code == 200
    for headers in (maya_phone, await on_the_phone(sam)):
        made = await api.post("/v1/bookings", headers=headers, json={"sessionId": session_id})
        assert made.status_code == 201, made.text[:200]
    assert (await api.patch("/v1/me/account", headers=maya_phone, json={"showNameInNewGroups": False})).status_code == 200
    [thread] = [row for row in await _threads(api, await on_the_phone(sam)) if row["kind"] == "offering"]
    members = await _members(api, await on_this_page(sam), thread["id"])
    maya_row = next(row for row in members["members"] if not row["me"] and not row["coach"])
    assert maya_row["label"] == "Maya Chen"
    assert maya_row["shownAs"] == "real"
    [stored] = await _db.db.query(
        "SELECT show_name AS show FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [thread["id"], maya["userId"]]
    )
    assert stored["show"] is True


async def test_joined_off_stays_aliased_after_pref_change(api: httpx.AsyncClient) -> None:
    _, session_id, _ = await _group()
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    for headers in (await on_the_phone(maya), await on_the_phone(sam)):
        made = await api.post("/v1/bookings", headers=headers, json={"sessionId": session_id})
        assert made.status_code == 201, made.text[:200]
    assert (await api.patch("/v1/me/account", headers=await on_the_phone(maya), json={"showNameInNewGroups": True})).status_code == 200
    [thread] = [row for row in await _threads(api, await on_the_phone(sam)) if row["kind"] == "offering"]
    body = await api.get(f"/v1/threads/{thread['id']}/members", headers=await on_this_page(sam))
    assert body.status_code == 200, body.text[:200]
    assert "Maya Chen" not in body.text
    [stored] = await _db.db.query(
        "SELECT show_name AS show, alias FROM conversation_members WHERE conversation_id = $1 AND user_id = $2",
        [thread["id"], maya["userId"]],
    )
    assert stored["show"] is False
    assert stored["alias"]


async def test_no_decision_means_alias_even_with_pref_on(api: httpx.AsyncClient) -> None:
    _, session_id, offering_id = await _group()
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    maya_phone = await on_the_phone(maya)
    made = await api.post("/v1/bookings", headers=maya_phone, json={"sessionId": session_id})
    assert made.status_code == 201, made.text[:200]
    made_sam = await api.post("/v1/bookings", headers=await on_the_phone(sam), json={"sessionId": session_id})
    assert made_sam.status_code == 201, made_sam.text[:200]
    await _db.db.query("DELETE FROM chat_first_join WHERE user_id = $1", [maya["userId"]])
    assert (await api.patch("/v1/me/account", headers=maya_phone, json={"showNameInNewGroups": True})).status_code == 200
    [thread] = [row for row in await _threads(api, await on_the_phone(sam)) if row["kind"] == "offering"]
    body = await api.get(f"/v1/threads/{thread['id']}/members", headers=await on_this_page(sam))
    assert "Maya Chen" not in body.text
    _ = offering_id


async def test_request_approved_off_projects_alias(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(
        teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all", levelSystem="ntrp", levelMin=3.5, levelMax=4.5
    )
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    maya_phone = await on_the_phone(maya)
    sam_phone = await on_the_phone(sam)
    sam_self = (await api.get("/v1/players", headers=sam_phone)).json()["items"][0]
    assert (await api.patch(f"/v1/players/{sam_self['id']}", headers=sam_phone, json={"ntrp": 4.0})).status_code == 200
    assert (await api.patch("/v1/me/account", headers=maya_phone, json={"showNameInNewGroups": True})).status_code == 200
    made = await api.post("/v1/bookings", headers=maya_phone, json={"sessionId": session["id"]})
    assert made.json()["booking"]["status"] == "requested"
    assert (await api.post("/v1/bookings", headers=sam_phone, json={"sessionId": session["id"]})).status_code == 201
    assert (await api.patch("/v1/me/account", headers=maya_phone, json={"showNameInNewGroups": False})).status_code == 200
    approved = await api.post(f"/v1/coach/bookings/{made.json()['booking']['id']}/approve", headers=keyed(await on_the_phone(teacher)), json={})
    assert approved.status_code in (200, 201), approved.text[:200]
    [thread] = [row for row in await _threads(api, await on_the_phone(sam)) if row["kind"] == "offering"]
    body = await api.get(f"/v1/threads/{thread['id']}/members", headers=await on_this_page(sam))
    assert body.status_code == 200, body.text[:200]
    assert "Maya Chen" not in body.text


async def test_parent_booking_only_a_kid_stays_aliased(api: httpx.AsyncClient) -> None:
    _, session_id, _ = await _group()
    parent = await world.player("Dana Cruz")
    kid = await world.junior(parent, "Leo Cruz", 2014)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    other = await world.player("Sam Okafor")
    parent_phone = await on_the_phone(parent)
    assert (await api.patch("/v1/me/account", headers=parent_phone, json={"showNameInNewGroups": True})).status_code == 200
    assert (await api.post("/v1/bookings", headers=parent_phone, json={"sessionId": session_id, "playerIds": [kid["id"]]})).status_code == 201
    assert (await api.post("/v1/bookings", headers=await on_the_phone(other), json={"sessionId": session_id})).status_code == 201
    [thread] = [row for row in await _threads(api, await on_the_phone(other)) if row["kind"] == "offering"]
    body = await api.get(f"/v1/threads/{thread['id']}/members", headers=await on_this_page(other))
    assert body.status_code == 200, body.text[:200]
    assert "Dana Cruz" not in body.text
