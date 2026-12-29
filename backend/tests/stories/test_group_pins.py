import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.conftest import keyed


async def _connect(a: str, b: str) -> None:
    low, high = sorted([a, b])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])


async def _group(api: httpx.AsyncClient, admin: dict, members: list, name: str) -> str:
    made = await api.post("/v1/threads/groups", headers=keyed(await on_the_phone(admin)), json={"name": name, "userIds": members})
    assert made.status_code == 201, made.text[:200]
    return made.json()["threadId"]


async def _world(api: httpx.AsyncClient) -> dict:
    admin = await world.player("Alex Rivera")
    parent = await world.player("Maya Chen")
    other = await world.player("Sam Okafor")
    for person in (parent, other):
        await _connect(admin["userId"], person["userId"])
    a = await _group(api, admin, [parent["userId"]], "Early crew")
    b = await _group(api, admin, [other["userId"]], "Late crew")
    assert (await api.post(f"/v1/threads/{b}/messages", headers=await on_the_phone(admin), json={"body": "newer"})).status_code == 201
    return {"coach": admin, "parent": parent, "other": other, "a": a, "b": b}


async def _order(api: httpx.AsyncClient, viewer: dict) -> list:
    listed = await api.get("/v1/threads", headers=await on_the_phone(viewer))
    assert listed.status_code == 200, listed.text[:200]
    return [(t["id"], t["pinned"]) for t in listed.json()["items"]]


async def test_pin_floats_first_for_that_viewer_only(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    assert [t for t, _ in await _order(api, w["coach"])] == [w["b"], w["a"]]
    assert (await api.put(f"/v1/threads/{w['a']}/pin", headers=await on_the_phone(w["coach"]), json={})).status_code == 204
    assert await _order(api, w["coach"]) == [(w["a"], True), (w["b"], False)]
    assert (await api.put(f"/v1/threads/{w['a']}/pin", headers=await on_the_phone(w["coach"]), json={})).status_code == 204
    assert [(t, p) for t, p in await _order(api, w["parent"])] == [(w["a"], False)]
    assert (await api.request("DELETE", f"/v1/threads/{w['a']}/pin", headers=await on_the_phone(w["coach"]))).status_code == 204
    order = await _order(api, w["coach"])
    assert [t for t, _ in order] == [w["b"], w["a"]]
    assert all(not p for _, p in order)


async def test_pin_state_on_read_and_strangers_refused(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    assert (await api.put(f"/v1/threads/{w['a']}/pin", headers=await on_the_phone(w["coach"]), json={})).status_code == 204
    seen = await api.get(f"/v1/threads/{w['a']}/messages", headers=await on_the_phone(w["coach"]))
    assert seen.json()["thread"]["pinned"] is True
    stranger = await world.player("Rae Outsider")
    assert refusal(await api.put(f"/v1/threads/{w['a']}/pin", headers=await on_the_phone(stranger), json={}))[0] == 404
    assert refusal(await api.request("DELETE", f"/v1/threads/{w['a']}/pin", headers=await on_the_phone(stranger)))[0] == 404
    assert await db.db.query("SELECT pinned_at FROM conversation_members WHERE user_id = $1", [stranger["userId"]]) == []


async def test_pin_reorder_is_deterministic_per_viewer(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach = await on_the_phone(w["coach"])
    cid = await _group(api, w["coach"], [w["other"]["userId"]], "Third crew")
    for tid in (w["a"], w["b"], cid):
        assert (await api.put(f"/v1/threads/{tid}/pin", headers=coach, json={})).status_code == 204
    assert [t for t, _ in await _order(api, w["coach"]) if _] == [w["a"], w["b"], cid]
    moved = await api.post(f"/v1/threads/{cid}/pin/move", headers=coach, json={"beforeThreadId": w["a"]})
    assert moved.json() == {"moved": True}, moved.text[:200]
    assert [t for t, _ in await _order(api, w["coach"]) if _] == [cid, w["a"], w["b"]]
    moved = await api.post(f"/v1/threads/{w['b']}/pin/move", headers=coach, json={"beforeThreadId": w["a"]})
    assert moved.json() == {"moved": True}
    assert [t for t, _ in await _order(api, w["coach"]) if _] == [cid, w["b"], w["a"]]
    moved = await api.post(f"/v1/threads/{w['b']}/pin/move", headers=coach, json={"beforeThreadId": w["a"]})
    assert moved.json() == {"moved": False}
    moved = await api.post(f"/v1/threads/{w['b']}/pin/move", headers=coach, json={"beforeThreadId": None})
    assert moved.json() == {"moved": True}
    assert [t for t, _ in await _order(api, w["coach"]) if _] == [cid, w["a"], w["b"]]
    moved = await api.post(f"/v1/threads/{w['b']}/pin/move", headers=coach, json={"beforeThreadId": None})
    assert moved.json() == {"moved": False}


async def test_reorder_refuses_unpinned_and_strangers(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach = await on_the_phone(w["coach"])
    assert (await api.put(f"/v1/threads/{w['a']}/pin", headers=coach, json={})).status_code == 204
    denied = await api.post(f"/v1/threads/{w['b']}/pin/move", headers=coach, json={"beforeThreadId": w["a"]})
    assert refusal(denied) == (409, "conflict", "not_pinned"), denied.text[:200]
    denied = await api.post(f"/v1/threads/{w['a']}/pin/move", headers=coach, json={"beforeThreadId": w["b"]})
    assert refusal(denied) == (409, "conflict", "not_pinned"), denied.text[:200]
    stranger = await world.player("Rae Outsider")
    assert refusal(await api.post(f"/v1/threads/{w['a']}/pin/move", headers=await on_the_phone(stranger), json={"beforeThreadId": None}))[0] == 404


async def test_direct_and_group_pins_order_together(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach = await on_the_phone(w["coach"])
    low, high = sorted([w["coach"]["userId"], w["parent"]["userId"]])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])
    opened = await api.post("/v1/threads", headers=coach, json={"userId": w["parent"]["userId"]})
    pid = opened.json()["threadId"]
    assert (await api.post(f"/v1/threads/{pid}/messages", headers=coach, json={"body": "hi"})).status_code == 201
    assert (await api.put(f"/v1/threads/{pid}/pin", headers=coach, json={})).status_code == 204
    assert (await api.put(f"/v1/threads/{w['a']}/pin", headers=coach, json={})).status_code == 204
    assert [t for t, _ in await _order(api, w["coach"]) if _] == [pid, w["a"]]
    assert (await api.post(f"/v1/threads/{w['a']}/pin/move", headers=coach, json={"beforeThreadId": pid})).json() == {"moved": True}
    assert [t for t, _ in await _order(api, w["coach"]) if _] == [w["a"], pid]
