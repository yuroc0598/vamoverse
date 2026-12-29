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
    await world.lesson(coach)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    for who in (maya, sam):
        booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(who)), json={"sessionId": session["id"]})
        assert booked.status_code == 201, booked.text[:200]
    maya_phone = await on_the_phone(maya)
    direct = (await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": coach["providerId"]})).json()["threadId"]
    group = (await api.post("/v1/threads", headers=_once(await on_the_phone(coach)), json={"offeringId": offering["id"]})).json()["threadId"]
    await api.post(f"/v1/threads/{direct}/messages", headers=_once(maya_phone), json={"body": "Saturday clinic plans"})
    await api.post(f"/v1/threads/{group}/messages", headers=_once(maya_phone), json={"body": "Saturday clinic plans"})
    return {"coach": coach, "maya": maya, "sam": sam, "direct": direct, "group": group}


async def test_search_finds_this_chat_only_with_jump(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    await db.db.query(
        "DELETE FROM messages WHERE conversation_id = ANY($1::text[]) AND kind = 'update' AND update_kind = 'booking_confirmed'", [[w["direct"], w["group"]]]
    )
    maya_phone = await on_the_phone(w["maya"])
    found = await api.post(f"/v1/threads/{w['direct']}/search", headers=maya_phone, json={"q": "CLINIC"})
    assert found.status_code == 200, found.text[:200]
    items = found.json()["items"]
    assert len(items) == 1 and items[0]["text"] == "Saturday clinic plans"
    assert items[0]["sender"]["mine"] is True
    assert "photo" not in items[0]["sender"] and "profile" not in items[0]["sender"] and "id" not in items[0]["sender"]
    other = await api.post(f"/v1/threads/{w['group']}/search", headers=maya_phone, json={"q": "clinic"})
    assert other.status_code == 200 and len(other.json()["items"]) == 1
    window = await api.get(f"/v1/threads/{w['direct']}/search-hits/{items[0]['messageId']}", headers=maya_phone)
    assert (window.status_code, window.json()["anchorId"]) == (200, items[0]["messageId"])


async def test_search_refuses_stranger_and_blocked_without_leak(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    stranger = await world.player("Rae Outsider")
    stranger_phone = await on_the_phone(stranger)
    denied = await api.post(f"/v1/threads/{w['direct']}/search", headers=stranger_phone, json={"q": "clinic"})
    assert refusal(denied)[0] in (403, 404), denied.text[:200]
    coach_phone = await on_the_phone(w["coach"])
    maya_phone = await on_the_phone(w["maya"])
    maya_direct = (await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": w["coach"]["providerId"]})).json()["threadId"]
    blocked = await api.put(f"/v1/threads/{maya_direct}/block", headers=coach_phone, json={})
    assert blocked.status_code == 204, blocked.text[:200]
    maya_phone = await on_the_phone(w["maya"])
    gone = await api.post(f"/v1/threads/{w['group']}/search", headers=maya_phone, json={"q": "clinic"})
    assert refusal(gone)[0] in (403, 404), gone.text[:200]


async def test_search_never_returns_system_lines_and_writes_nothing(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_phone = await on_the_phone(w["maya"])
    before = await db.db.query("SELECT count(*) AS n FROM messages")
    found = await api.post(f"/v1/threads/{w['group']}/search", headers=maya_phone, json={"q": "booked"})
    assert found.status_code == 200, found.text[:200]
    assert all(item.get("kind", "text") == "text" for item in found.json()["items"])
    after = await db.db.query("SELECT count(*) AS n FROM messages")
    assert after == before
    listed = (await api.get("/v1/threads", headers=maya_phone)).json()["items"]
    assert all(t["unread"] == 0 for t in listed)


async def test_search_answers_private_without_query_in_log(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_phone = await on_the_phone(w["maya"])
    found = await api.post(f"/v1/threads/{w['direct']}/search", headers=maya_phone, json={"q": "clinic"})
    assert found.status_code == 200, found.text[:200]
    assert "no-store" in found.headers.get("cache-control", "").lower() or "private" in found.headers.get("cache-control", "").lower()
    [row] = await db.db.query("SELECT count(*) AS n FROM activity_log WHERE props::text LIKE '%clinic%'")
    assert row["n"] == 0
