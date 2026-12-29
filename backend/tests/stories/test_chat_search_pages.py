from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    await world.lesson(coach, capacity=10)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    for who in (maya, sam):
        booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(who)), json={"sessionId": session["id"]})
        assert booked.status_code == 201, booked.text[:200]
    maya_phone = await on_the_phone(maya)
    direct = (await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": coach["providerId"]})).json()["threadId"]
    group = (await api.post("/v1/threads", headers=_once(await on_the_phone(coach)), json={"offeringId": offering["id"]})).json()["threadId"]
    return {"coach": coach, "maya": maya, "sam": sam, "direct": direct, "group": group}


async def test_search_matches_literally_and_body_only(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_phone = await on_the_phone(w["maya"])
    for body in ("50% off", "a_b", "x.y", "plain"):
        sent = await api.post(f"/v1/threads/{w['group']}/messages", headers=_once(maya_phone), json={"body": body})
        assert sent.status_code == 201, sent.text[:200]

    async def texts(q: str) -> list[str]:
        found = await api.post(f"/v1/threads/{w['group']}/search", headers=maya_phone, json={"q": q})
        assert found.status_code == 200, found.text[:200]
        return [item["text"] for item in found.json()["items"]]

    assert await texts("%") == ["50% off"]
    assert await texts("_") == ["a_b"]
    assert await texts(".") == ["x.y"]
    assert await texts("p.a") == []
    name_hit = await api.post(f"/v1/threads/{w['group']}/search", headers=maya_phone, json={"q": "Maya"})
    assert name_hit.status_code == 200, name_hit.text[:200]
    assert all("Maya" not in (item.get("text") or "") for item in name_hit.json()["items"])


async def test_search_shows_deleted_sender_as_chat_does(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    sam_phone = await on_the_phone(w["sam"])
    sent = await api.post(f"/v1/threads/{w['group']}/messages", headers=_once(sam_phone), json={"body": "Sam note here"})
    assert sent.status_code == 201, sent.text[:200]
    await db.db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [w["sam"]["userId"]])
    maya_phone = await on_the_phone(w["maya"])
    found = await api.post(f"/v1/threads/{w['group']}/search", headers=maya_phone, json={"q": "note"})
    assert found.status_code == 200, found.text[:200]
    [hit] = found.json()["items"]
    read = await api.get(f"/v1/threads/{w['group']}/messages", headers=maya_phone)
    assert read.status_code == 200, read.text[:200]
    shown = next(m for m in read.json()["messages"] if m["id"] == hit["messageId"])
    assert hit["sender"]["label"] == shown["senderName"]


async def test_search_pages_without_repeat_or_skip(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_phone = await on_the_phone(w["maya"])
    for n in range(5):
        sent = await api.post(f"/v1/threads/{w['group']}/messages", headers=_once(maya_phone), json={"body": f"paging marker {n}"})
        assert sent.status_code == 201, sent.text[:200]
    first = await api.post(f"/v1/threads/{w['group']}/search", headers=maya_phone, json={"q": "paging", "limit": 2})
    assert first.status_code == 200, first.text[:200]
    page1 = first.json()
    assert len(page1["items"]) == 2 and page1["next"]
    second = await api.post(f"/v1/threads/{w['group']}/search", headers=maya_phone, json={"q": "paging", "limit": 2, "after": page1["next"]})
    assert second.status_code == 200, second.text[:200]
    ids1 = [i["messageId"] for i in page1["items"]]
    ids2 = [i["messageId"] for i in second.json()["items"]]
    assert not (set(ids1) & set(ids2))
    assert (
        len(ids1)
        + len(ids2)
        + len(
            (await api.post(f"/v1/threads/{w['group']}/search", headers=maya_phone, json={"q": "paging", "limit": 2, "after": second.json()["next"]})).json()[
                "items"
            ]
        )
        == 5
    )


async def test_direct_search_both_sides_mirrors_reading(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_phone = await on_the_phone(w["maya"])
    coach_phone = await on_the_phone(w["coach"])
    sent = await api.post(f"/v1/threads/{w['direct']}/messages", headers=_once(maya_phone), json={"body": "direct hello"})
    assert sent.status_code == 201, sent.text[:200]
    for phone in (maya_phone, coach_phone):
        found = await api.post(f"/v1/threads/{w['direct']}/search", headers=phone, json={"q": "hello"})
        assert found.status_code == 200, found.text[:200]
        assert len(found.json()["items"]) == 1
    blocked = await api.put(f"/v1/threads/{w['direct']}/block", headers=coach_phone, json={})
    assert blocked.status_code == 204, blocked.text[:200]
    still = await api.post(f"/v1/threads/{w['direct']}/search", headers=maya_phone, json={"q": "hello"})
    assert still.status_code == 200 and len(still.json()["items"]) == 1


async def test_jump_refuses_stale_and_foreign_source(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_phone = await on_the_phone(w["maya"])
    sent = await api.post(f"/v1/threads/{w['group']}/messages", headers=_once(maya_phone), json={"body": "jumpable note"})
    assert sent.status_code == 201, sent.text[:200]
    message_id = sent.json()["id"]
    stale = await api.get(f"/v1/threads/{w['direct']}/search-hits/{message_id}", headers=maya_phone)
    assert refusal(stale)[0] in (400, 403, 404), stale.text[:200]
    missing = await api.get(f"/v1/threads/{w['group']}/search-hits/msg_doesnotexist000000", headers=maya_phone)
    assert refusal(missing)[0] in (400, 403, 404), missing.text[:200]


async def test_search_denies_ended_booking_without_syncing(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach_phone = await on_the_phone(w["coach"])
    sent = await api.post(f"/v1/threads/{w['group']}/messages", headers=_once(coach_phone), json={"body": "stale words"})
    assert sent.status_code == 201, sent.text[:200]
    sam_phone = await on_the_phone(w["sam"])
    hit = await api.post(f"/v1/threads/{w['group']}/search", headers=sam_phone, json={"q": "stale"})
    assert hit.status_code == 200 and len(hit.json()["items"]) == 1
    message_id = hit.json()["items"][0]["messageId"]
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE booked_by_user_id = $1", [w["sam"]["userId"]])
    await db.db.query("UPDATE sessions SET status = 'cancelled'")
    await db.db.query("UPDATE clients SET status = 'archived' WHERE player_id = $1", [w["sam"]["playerId"]])
    kept = await db.db.query(
        "SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL",
        [w["group"], w["sam"]["userId"]],
    )
    assert len(kept) == 1
    denied = await api.post(f"/v1/threads/{w['group']}/search", headers=sam_phone, json={"q": "stale"})
    assert refusal(denied)[0] in (403, 404), denied.text[:200]
    jump = await api.get(f"/v1/threads/{w['group']}/search-hits/{message_id}", headers=sam_phone)
    assert refusal(jump)[0] in (403, 404), jump.text[:200]
    kept_after = await db.db.query(
        "SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL",
        [w["group"], w["sam"]["userId"]],
    )
    assert len(kept_after) == 1
