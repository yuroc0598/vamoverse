from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import delete_account, on_the_phone


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    await world.lesson(coach)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    for who in (maya, sam):
        booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(who)), json={"sessionId": session["id"]})
        assert booked.status_code == 201, booked.text[:200]
    await db.db.query("UPDATE users SET avatar_url = 'https://img.example/maya.png' WHERE id = $1", [maya["userId"]])
    await db.db.query("UPDATE users SET avatar_url = 'https://img.example/alex.png' WHERE id = $1", [coach["userId"]])
    maya_phone = await on_the_phone(maya)
    maya_thread = (await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": coach["providerId"]})).json()["threadId"]
    sam_thread = (await api.post("/v1/threads", headers=_once(await on_the_phone(sam)), json={"providerId": coach["providerId"]})).json()["threadId"]
    [row] = await db.db.query("SELECT slug FROM providers WHERE user_id = $1", [coach["userId"]])
    return {"coach": coach, "maya": maya, "sam": sam, "maya_thread": maya_thread, "sam_thread": sam_thread, "slug": row["slug"]}


async def _peer(api: httpx.AsyncClient, phone: dict, thread_id: str) -> dict:
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=phone)
    assert read.status_code == 200, read.text[:200]
    return read.json()["thread"]["peer"]


async def _cancel_bookings_by(column: str, value: str) -> None:
    await db.db.query(f"UPDATE bookings SET status = 'cancelled' WHERE {column} = $1", [value])


async def _delete(api: httpx.AsyncClient, phone: dict) -> None:
    deleted = await delete_account(api, _once(phone))
    assert deleted.status_code in (200, 204), deleted.text[:200]


async def test_deleted_client_shows_anonymized_peer_and_leaves_others(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach_phone = await on_the_phone(w["coach"])
    assert await _peer(api, coach_phone, w["maya_thread"]) == {
        "userId": w["maya"]["userId"],
        "label": "Maya Chen",
        "photoUrl": "https://img.example/maya.png",
        "shownAs": "real",
        "profile": {"type": "person", "playerId": w["maya"]["playerId"]},
    }
    await _cancel_bookings_by("booked_by_user_id", w["maya"]["userId"])
    await _delete(api, await on_the_phone(w["maya"]))
    assert await _peer(api, coach_phone, w["maya_thread"]) == {
        "userId": w["maya"]["userId"],
        "label": "Deleted user",
        "photoUrl": None,
        "shownAs": "real",
        "profile": None,
    }
    sam_peer = await _peer(api, coach_phone, w["sam_thread"])
    assert (sam_peer["label"], sam_peer["profile"]) == ("Sam Okafor", {"type": "person", "playerId": w["sam"]["playerId"]})


async def test_deleted_provider_shows_anonymized_peer_to_clients(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_phone = await on_the_phone(w["maya"])
    assert await _peer(api, maya_phone, w["maya_thread"]) == {
        "userId": w["coach"]["userId"],
        "label": "Alex Rivera",
        "photoUrl": "https://img.example/alex.png",
        "shownAs": "real",
        "profile": {"type": "provider", "slug": w["slug"]},
    }
    await _cancel_bookings_by("provider_id", w["coach"]["providerId"])
    await _delete(api, await on_the_phone(w["coach"]))
    for thread_id in (w["maya_thread"], w["sam_thread"]):
        peer = await _peer(api, await on_the_phone(w["sam"] if thread_id == w["sam_thread"] else w["maya"]), thread_id)
        assert peer == {"userId": w["coach"]["userId"], "label": "Deleted user", "photoUrl": None, "shownAs": "real", "profile": None}


async def test_deleted_friend_keeps_title_but_loses_peer(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya = w["maya"]
    friend = await world.player("Fran Lee")
    await db.db.query("UPDATE users SET avatar_url = 'https://img.example/fran.png' WHERE id = $1", [friend["userId"]])
    maya_phone = await on_the_phone(maya)
    asked = await api.post("/v1/connection-requests", headers=_once(maya_phone), json={"userId": friend["userId"]})
    assert asked.status_code == 201, asked.text[:200]
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=_once(await on_the_phone(friend)))
    assert accepted.status_code == 201, accepted.text[:200]
    opened = await api.post("/v1/threads", headers=_once(maya_phone), json={"userId": friend["userId"]})
    assert opened.status_code == 201, opened.text[:200]
    thread_id = opened.json()["threadId"]
    assert await _peer(api, maya_phone, thread_id) == {
        "userId": friend["userId"],
        "label": "Fran Lee",
        "photoUrl": "https://img.example/fran.png",
        "shownAs": "real",
        "profile": {"type": "account", "userId": friend["userId"]},
    }
    await _delete(api, await on_the_phone(friend))
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=maya_phone)
    assert read.status_code == 200, read.text[:200]
    assert read.json()["thread"]["peer"] == {"userId": friend["userId"], "label": "Deleted user", "photoUrl": None, "shownAs": "real", "profile": None}
    assert read.json()["thread"]["title"] == "Deleted user"
