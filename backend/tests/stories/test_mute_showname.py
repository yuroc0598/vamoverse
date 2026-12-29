import httpx

from app.core import db as _db
from app.domains.connections.service.connections import accept_request, request_connection
from tests import world
from tests.api.people import on_the_phone


async def _pair() -> tuple[dict, dict, dict, dict]:
    alex = await world.coach("Alex Rivera")
    maya = await world.player("Maya Chen")
    asked = await request_connection(_db.db, maya, alex["userId"], "Hi")
    await accept_request(_db.db, alex, asked["requestId"])
    return alex, await on_the_phone(alex), maya, await on_the_phone(maya)


async def _start(headers, body: dict, api: httpx.AsyncClient) -> str:
    done = await api.post("/v1/threads", headers=headers, json=body)
    assert done.status_code == 201, done.text[:300]
    return done.json()["threadId"]


async def _read(api: httpx.AsyncClient, headers, thread_id: str) -> dict:
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=headers)
    assert seen.status_code == 200, seen.text[:300]
    return seen.json()["thread"]


async def test_mute_toggle_writes_and_reads_reflect_each_step(api: httpx.AsyncClient) -> None:
    alex, _, _, maya = await _pair()
    tid = await _start(maya, {"providerId": alex["providerId"]}, api)
    assert (await api.put(f"/v1/threads/{tid}/muted", headers=maya, json={"muted": True})).json()["muted"] is True
    assert (await _read(api, maya, tid))["muted"] is True
    assert (await api.put(f"/v1/threads/{tid}/muted", headers=maya, json={"muted": False})).json()["muted"] is False
    assert (await _read(api, maya, tid))["muted"] is False
    listed = (await api.get("/v1/threads", headers=maya)).json()["items"]
    assert next(t for t in listed if t["id"] == tid)["muted"] is False
    assert (await api.put(f"/v1/threads/{tid}/muted", headers=maya, json={"muted": True})).json()["muted"] is True
    assert (await _read(api, maya, tid))["muted"] is True


async def test_show_name_toggle_writes_but_host_sees_real(api: httpx.AsyncClient) -> None:
    alex, alex_headers, _, _ = await _pair()
    dave = await world.player("Dave Kim")
    asked = await request_connection(_db.db, dave, alex["userId"], "Hi")
    await accept_request(_db.db, alex, asked["requestId"])
    made = await api.post("/v1/threads/groups", headers=alex_headers, json={"name": "G", "userIds": [dave["userId"]]})
    assert made.status_code == 201, made.text[:300]
    tid = made.json()["threadId"]

    async def shown_as() -> str:
        members = await api.get(f"/v1/threads/{tid}/members", headers=alex_headers)
        assert members.status_code == 200, members.text[:300]
        return next(m for m in members.json()["members"] if not m["me"])["shownAs"]

    assert await shown_as() == "real"
    assert (await api.put(f"/v1/threads/{tid}/show-name", headers=await on_the_phone(dave), json={"show": False})).json()["show"] is False
    assert await shown_as() == "real"
    assert (await api.put(f"/v1/threads/{tid}/show-name", headers=await on_the_phone(dave), json={"show": True})).json()["show"] is True
    assert await shown_as() == "real"
