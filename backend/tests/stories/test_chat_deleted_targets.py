from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import delete_account, on_the_phone, refusal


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
    maya_phone = await on_the_phone(maya)
    coach_phone = await on_the_phone(coach)
    direct = (await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": coach["providerId"]})).json()["threadId"]
    group = (await api.post("/v1/threads", headers=_once(coach_phone), json={"offeringId": offering["id"]})).json()["threadId"]
    await api.post(f"/v1/threads/{direct}/messages", headers=_once(maya_phone), json={"body": "Maya says hi"})
    await api.post(f"/v1/threads/{direct}/messages", headers=_once(coach_phone), json={"body": "Coach says hi"})
    await api.post(f"/v1/threads/{group}/messages", headers=_once(maya_phone), json={"body": "Maya in group"})
    sam_phone = await on_the_phone(sam)
    await api.post(f"/v1/threads/{group}/messages", headers=_once(sam_phone), json={"body": "Sam in group"})
    [row] = await db.db.query("SELECT slug FROM providers WHERE user_id = $1", [coach["userId"]])
    return {"coach": coach, "maya": maya, "sam": sam, "direct": direct, "group": group, "slug": row["slug"]}


async def _sent_by(api: httpx.AsyncClient, phone: dict, thread_id: str, body: str) -> dict:
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=phone)
    assert read.status_code == 200, read.text[:200]
    return next(m for m in read.json()["messages"] if m.get("body") == body)


async def _deleted_at(user_id: str) -> object:
    [row] = await db.db.query("SELECT deleted_at FROM users WHERE id = $1", [user_id])
    return row["deleted_at"]


async def _message_rows() -> list:
    return await db.db.query("SELECT id, body FROM messages ORDER BY id")


async def test_deleted_client_loses_person_targets_but_messages_stay(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach_phone = await on_the_phone(w["coach"])
    assert (await _sent_by(api, coach_phone, w["direct"], "Maya says hi"))["senderProfile"] == {"type": "person", "playerId": w["maya"]["playerId"]}
    before = await _message_rows()
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE booked_by_user_id = $1", [w["maya"]["userId"]])
    deleted = await delete_account(api, _once(await on_the_phone(w["maya"])))
    assert deleted.status_code in (200, 204), deleted.text[:200]
    assert await _deleted_at(w["maya"]["userId"]) is not None
    assert await _deleted_at(w["sam"]["userId"]) is None
    assert (await _sent_by(api, coach_phone, w["direct"], "Maya says hi"))["senderProfile"] is None
    assert (await _sent_by(api, coach_phone, w["group"], "Maya in group"))["senderProfile"] is None
    assert (await _sent_by(api, coach_phone, w["group"], "Sam in group"))["senderProfile"] == {"type": "person", "playerId": w["sam"]["playerId"]}
    assert await _message_rows() == before
    listed = (await api.get("/v1/threads", headers=coach_phone)).json()["items"]
    assert next(t for t in listed if t["id"] == w["direct"])["title"] == "Deleted user"


async def test_deleted_provider_loses_provider_target(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_phone = await on_the_phone(w["maya"])
    assert (await _sent_by(api, maya_phone, w["direct"], "Coach says hi"))["senderProfile"] == {"type": "provider", "slug": w["slug"]}
    before = await _message_rows()
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE provider_id = $1", [w["coach"]["providerId"]])
    deleted = await delete_account(api, _once(await on_the_phone(w["coach"])))
    assert deleted.status_code in (200, 204), deleted.text[:200]
    assert await _deleted_at(w["coach"]["userId"]) is not None
    assert (await _sent_by(api, maya_phone, w["direct"], "Coach says hi"))["senderProfile"] is None
    assert await _message_rows() == before
    [row] = await db.db.query("SELECT count(*) AS n FROM providers WHERE user_id = $1", [w["coach"]["userId"]])
    assert row["n"] == 1


async def test_refused_delete_sets_no_fact(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_phone = await on_the_phone(w["maya"])
    refused = await delete_account(api, _once(maya_phone))
    assert refusal(refused)[0] == 409, refused.text[:200]
    assert await _deleted_at(w["maya"]["userId"]) is None
    [row] = await db.db.query("SELECT display_name FROM users WHERE id = $1", [w["maya"]["userId"]])
    assert row["display_name"] == "Maya Chen"


async def test_lookalike_name_without_fact_keeps_targets(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach_phone = await on_the_phone(w["coach"])
    await db.db.query("UPDATE users SET display_name = 'Deleted user' WHERE id = $1", [w["sam"]["userId"]])
    assert await _deleted_at(w["sam"]["userId"]) is None
    assert (await _sent_by(api, coach_phone, w["group"], "Sam in group"))["senderProfile"] == {"type": "person", "playerId": w["sam"]["playerId"]}
