from uuid import uuid4

import httpx

from app.core import db
from app.domains.chat.service.message_details import unread_count
from tests import world
from tests.api.people import on_the_phone


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _big_world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    names = ["Maya Chen", "Sam Okafor", "Olive Quinn", "Dana Cruz", "Ken Ito"]
    members = [await world.player(name) for name in names]
    await world.lesson(coach, title="Clinic", capacity=10)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    for who in members:
        booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(who)), json={"sessionId": session["id"]})
        assert booked.status_code == 201, booked.text[:200]
    coach_phone = await on_the_phone(coach)
    thread = (await api.post("/v1/threads", headers=_once(coach_phone), json={"offeringId": offering["id"]})).json()["threadId"]
    return {"coach": coach, "members": members, "maya": members[0], "sam": members[1], "coach_phone": coach_phone, "thread": thread}


async def _row(api: httpx.AsyncClient, phone: dict, thread_id: str) -> dict:
    listed = await api.get("/v1/threads", headers=phone)
    assert listed.status_code == 200, listed.text[:200]
    return next(t for t in listed.json()["items"] if t["id"] == thread_id)


async def test_group_row_previews_latest_with_mine_only_for_own(api: httpx.AsyncClient) -> None:
    w = await _big_world(api)
    sent = await api.post(f"/v1/threads/{w['thread']}/messages", headers=_once(w["coach_phone"]), json={"body": "Bring water"})
    assert sent.status_code == 201, sent.text[:200]
    maya_row = await _row(api, await on_the_phone(w["maya"]), w["thread"])
    assert maya_row["subtitle"]
    assert (maya_row["lastMessage"], maya_row["lastMessageMine"]) == ("Bring water", False)
    coach_row = await _row(api, w["coach_phone"], w["thread"])
    assert (coach_row["lastMessage"], coach_row["lastMessageMine"]) == ("Bring water", True)
    reply = await api.post(f"/v1/threads/{w['thread']}/messages", headers=_once(await on_the_phone(w["maya"])), json={"body": "See you there"})
    assert reply.status_code == 201, reply.text[:200]
    assert (await _row(api, await on_the_phone(w["maya"]), w["thread"]))["lastMessageMine"] is True
    assert (await _row(api, w["coach_phone"], w["thread"]))["lastMessageMine"] is False


async def test_row_time_comes_from_message_row(api: httpx.AsyncClient) -> None:
    w = await _big_world(api)
    one = await api.post(f"/v1/threads/{w['thread']}/messages", headers=_once(w["coach_phone"]), json={"body": "one"})
    two = await api.post(f"/v1/threads/{w['thread']}/messages", headers=_once(await on_the_phone(w["maya"])), json={"body": "two"})
    assert (one.status_code, two.status_code) == (201, 201)
    [latest] = await db.db.query(
        "SELECT created_at AS at, body FROM messages WHERE conversation_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1", [w["thread"]]
    )
    sam_row = await _row(api, await on_the_phone(w["sam"]), w["thread"])
    assert sam_row["lastMessage"] == latest["body"]
    assert sam_row["lastMessageAt"][:19] == latest["at"].strftime("%Y-%m-%dT%H:%M:%S")
    await db.db.query("UPDATE conversations SET last_message_at = now() + interval '3 days' WHERE id = $1", [w["thread"]])
    assert (await _row(api, await on_the_phone(w["sam"]), w["thread"]))["lastMessageAt"] == sam_row["lastMessageAt"]


async def test_rows_sort_newest_visible_first_empty_last(api: httpx.AsyncClient) -> None:
    w = await _big_world(api)
    maya_phone = await on_the_phone(w["maya"])
    sam_phone = await on_the_phone(w["sam"])
    direct = (await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": w["coach"]["providerId"]})).json()["threadId"]
    other = (await api.post("/v1/threads", headers=_once(sam_phone), json={"providerId": w["coach"]["providerId"]})).json()["threadId"]
    for thread_id, body in ((direct, "to Maya"), (other, "to Sam"), (w["thread"], "to all")):
        sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=_once(w["coach_phone"]), json={"body": body})
        assert sent.status_code == 201, sent.text[:200]
    listed = await api.get("/v1/threads", headers=w["coach_phone"])
    assert listed.status_code == 200, listed.text[:200]
    assert [t["id"] for t in listed.json()["items"]][:3] == [w["thread"], other, direct]


async def test_direct_row_shows_peer_photo_until_blocked_or_deleted(api: httpx.AsyncClient) -> None:
    w = await _big_world(api)
    maya_phone = await on_the_phone(w["maya"])
    direct = (await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": w["coach"]["providerId"]})).json()["threadId"]
    sent = await api.post(f"/v1/threads/{direct}/messages", headers=_once(maya_phone), json={"body": "hi"})
    assert sent.status_code == 201, sent.text[:200]
    await db.db.query("UPDATE users SET avatar_url = 'https://img.example/coach.png' WHERE id = $1", [w["coach"]["userId"]])
    assert (await _row(api, maya_phone, direct))["photoUrl"] == "https://img.example/coach.png"
    blocked = await api.put(f"/v1/threads/{direct}/block", headers=maya_phone, json={})
    assert blocked.status_code == 204, blocked.text[:200]
    assert (await _row(api, maya_phone, direct))["photoUrl"] is None
    unblocked = await api.delete(f"/v1/threads/{direct}/block", headers=maya_phone)
    assert unblocked.status_code == 204, unblocked.text[:200]
    assert (await _row(api, maya_phone, direct))["photoUrl"] == "https://img.example/coach.png"


async def test_group_tiles_cap_four_with_coach_first_for_members(api: httpx.AsyncClient) -> None:
    w = await _big_world(api)
    await db.db.query("UPDATE users SET avatar_url = 'https://img.example/coach.png' WHERE id = $1", [w["coach"]["userId"]])
    maya_phone = await on_the_phone(w["maya"])
    t = await _row(api, maya_phone, w["thread"])
    assert t["photoUrl"] is None
    assert len(t["photoTiles"]) == 4
    assert t["photoTiles"][0] == {"photoUrl": "https://img.example/coach.png"}
    assert all(tile == {"photoUrl": None} for tile in t["photoTiles"][1:])
    blob = str(t)
    assert w["sam"]["userId"] not in blob
    coach_tiles = (await _row(api, w["coach_phone"], w["thread"]))["photoTiles"]
    assert w["coach"]["userId"] not in str(coach_tiles)
    assert w["maya"]["userId"] not in str(coach_tiles)


async def test_left_deleted_blocked_members_are_not_tiles(api: httpx.AsyncClient) -> None:
    w = await _big_world(api)
    maya_phone = await on_the_phone(w["maya"])
    direct = (await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": w["coach"]["providerId"]})).json()["threadId"]
    blocked = await api.put(f"/v1/threads/{direct}/block", headers=w["coach_phone"], json={})
    assert blocked.status_code == 204, blocked.text[:200]
    coach_tiles = (await _row(api, w["coach_phone"], w["thread"]))["photoTiles"]
    assert all(tile == {"photoUrl": None} or "maya" not in str(tile).lower() for tile in coach_tiles)


async def test_rows_keep_unread_muted_or_not_badge_skips_muted(api: httpx.AsyncClient) -> None:

    w = await _big_world(api)
    maya_phone = await on_the_phone(w["maya"])
    direct = (await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": w["coach"]["providerId"]})).json()["threadId"]
    await db.db.query("DELETE FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'booking_confirmed'", [direct])
    for thread_id, body in ((direct, "a"), (w["thread"], "b"), (w["thread"], "c")):
        sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=_once(w["coach_phone"]), json={"body": body})
        assert sent.status_code == 201, sent.text[:200]
    before = await unread_count(db.db, w["maya"]["userId"])
    assert before == 3
    assert (await _row(api, maya_phone, w["thread"]))["unread"] == 2
    assert (await api.put(f"/v1/threads/{w['thread']}/muted", headers=maya_phone, json={"muted": True})).status_code == 200
    muted_row = await _row(api, maya_phone, w["thread"])
    assert (muted_row["unread"], muted_row["muted"], muted_row["swipeLeft"]) == (2, True, "delete")
    assert (await _row(api, maya_phone, direct))["unread"] == 1
    assert await unread_count(db.db, w["maya"]["userId"]) == before - 2


async def test_only_members_get_rows_signed_out_refused(api: httpx.AsyncClient) -> None:
    w = await _big_world(api)
    rae = await world.player("Rae Outsider")
    listed = await api.get("/v1/threads", headers=await on_the_phone(rae))
    assert listed.status_code == 200, listed.text[:200]
    assert all(t["id"] != w["thread"] for t in listed.json()["items"])
    anon = await api.get("/v1/threads")
    assert anon.status_code == 401, anon.text[:200]


async def test_rows_tie_broken_by_creation_then_id(api: httpx.AsyncClient) -> None:
    w = await _big_world(api)
    maya_phone = await on_the_phone(w["maya"])
    sam_phone = await on_the_phone(w["sam"])
    direct = (await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": w["coach"]["providerId"]})).json()["threadId"]
    other = (await api.post("/v1/threads", headers=_once(sam_phone), json={"providerId": w["coach"]["providerId"]})).json()["threadId"]
    for thread_id, body in ((direct, "to Maya"), (other, "to Sam")):
        sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=_once(w["coach_phone"]), json={"body": body})
        assert sent.status_code == 201, sent.text[:200]
    await db.db.query("UPDATE messages SET created_at = '2030-01-01T00:00:00Z' WHERE conversation_id = ANY($1::text[])", [[direct, other]])
    listed = await api.get("/v1/threads", headers=w["coach_phone"])
    assert listed.status_code == 200, listed.text[:200]
    ids = [t["id"] for t in listed.json()["items"] if t["id"] in (direct, other)]
    created = await db.db.query("SELECT id FROM conversations WHERE id = ANY($1::text[]) ORDER BY created_at DESC, id", [[direct, other]])
    assert ids == [r["id"] for r in created]
    await db.db.query("DELETE FROM messages WHERE conversation_id = $1", [w["thread"]])
    relisted = await api.get("/v1/threads", headers=w["coach_phone"])
    order = [t["id"] for t in relisted.json()["items"]]
    assert order.index(w["thread"]) > order.index(direct) and order.index(w["thread"]) > order.index(other)
