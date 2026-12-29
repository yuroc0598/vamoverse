from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _pair(api: httpx.AsyncClient) -> dict:
    abe = await world.player("Abe Lin")
    beth = await world.player("Beth Ray")
    abe_phone = await on_the_phone(abe)
    asked = await api.post("/v1/connection-requests", headers=_once(abe_phone), json={"userId": beth["userId"]})
    assert asked.status_code == 201, asked.text[:200]
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=_once(await on_the_phone(beth)))
    assert accepted.status_code == 201, accepted.text[:200]
    opened = await api.post("/v1/threads", headers=_once(abe_phone), json={"userId": beth["userId"]})
    assert opened.status_code == 201, opened.text[:200]
    return {"abe": abe, "beth": beth, "thread": opened.json()["threadId"]}


async def _peer(api: httpx.AsyncClient, phone: dict, thread_id: str) -> dict:
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=phone)
    assert read.status_code == 200, read.text[:200]
    return read.json()["thread"]["peer"]


async def test_pair_peer_shows_each_other_only(api: httpx.AsyncClient) -> None:
    p = await _pair(api)
    abe_peer = await _peer(api, await on_the_phone(p["abe"]), p["thread"])
    assert abe_peer["label"] == "Beth Ray"
    assert abe_peer["photoUrl"] is None or isinstance(abe_peer["photoUrl"], str)
    beth_peer = await _peer(api, await on_the_phone(p["beth"]), p["thread"])
    assert beth_peer["label"] == "Abe Lin"


async def test_blocked_peer_keeps_label_drops_portrait_and_target(api: httpx.AsyncClient) -> None:
    p = await _pair(api)
    abe_phone = await on_the_phone(p["abe"])
    await db.db.query("UPDATE users SET avatar_url = 'https://img.example/beth.png' WHERE id = $1", [p["beth"]["userId"]])
    before = await _peer(api, abe_phone, p["thread"])
    assert before == {
        "userId": p["beth"]["userId"],
        "label": "Beth Ray",
        "photoUrl": "https://img.example/beth.png",
        "shownAs": "real",
        "profile": {"type": "account", "userId": p["beth"]["userId"]},
    }
    blocked = await api.put(f"/v1/threads/{p['thread']}/block", headers=abe_phone, json={})
    assert blocked.status_code == 204, blocked.text[:200]
    after = await _peer(api, abe_phone, p["thread"])
    assert after["label"] == "Beth Ray"
    assert after["photoUrl"] is None and after["profile"] is None
    unblocked = await api.delete(f"/v1/threads/{p['thread']}/block", headers=abe_phone)
    assert unblocked.status_code == 204, unblocked.text[:200]
    assert await _peer(api, abe_phone, p["thread"]) == before


async def test_peer_is_null_in_group_threads(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    maya = await world.player("Maya Chen")
    await world.lesson(coach)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(maya)), json={"sessionId": session["id"]})
    assert booked.status_code == 201, booked.text[:200]
    thread = (await api.post("/v1/threads", headers=_once(await on_the_phone(coach)), json={"offeringId": offering["id"]})).json()["threadId"]
    read = await api.get(f"/v1/threads/{thread}/messages", headers=await on_the_phone(maya))
    assert read.status_code == 200, read.text[:200]
    assert read.json()["thread"]["peer"] is None
