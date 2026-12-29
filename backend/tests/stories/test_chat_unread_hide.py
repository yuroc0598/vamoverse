from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _setup(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    player = await world.player()
    coach_phone = await on_the_phone(coach)
    player_phone = await on_the_phone(player)
    await world.lesson(coach)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    booked = await api.post("/v1/bookings", headers=_once(player_phone), json={"sessionId": session["id"]})
    assert booked.status_code == 201, booked.text[:200]
    direct = (await api.post("/v1/threads", headers=_once(player_phone), json={"providerId": coach["providerId"]})).json()["threadId"]
    await api.post(f"/v1/threads/{direct}/messages", headers=_once(player_phone), json={"body": "Hi"})
    group = (await api.post("/v1/threads", headers=_once(coach_phone), json={"offeringId": offering["id"]})).json()["threadId"]
    return {"coach": coach, "player": player, "coach_phone": coach_phone, "player_phone": player_phone, "direct": direct, "group": group}


async def _row(api: httpx.AsyncClient, phone: dict, thread_id: str) -> dict | None:
    items = (await api.get("/v1/threads", headers=phone)).json()["items"]
    return next((t for t in items if t["id"] == thread_id), None)


async def test_swipe_left_is_delete_everywhere(api: httpx.AsyncClient) -> None:
    s = await _setup(api)
    for phone in (s["coach_phone"], s["player_phone"]):
        for thread_id in (s["direct"], s["group"]):
            row = await _row(api, phone, thread_id)
            assert row is not None and row["swipeLeft"] == "delete", (thread_id, row)
    muted = await api.put(f"/v1/threads/{s['group']}/muted", headers=s["player_phone"], json={"muted": True})
    assert muted.json()["muted"] is True
    assert (await _row(api, s["player_phone"], s["group"]))["swipeLeft"] == "delete"


async def test_mark_unread_is_per_person_and_clears_on_open(api: httpx.AsyncClient) -> None:
    s = await _setup(api)
    await db.db.query("DELETE FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'booking_confirmed'", [s["direct"]])
    read = await api.get(f"/v1/threads/{s['direct']}/messages", headers=s["coach_phone"])
    assert read.status_code == 200
    marked = await api.put(f"/v1/threads/{s['direct']}/unread", headers=s["coach_phone"], json={"unread": True})
    assert marked.status_code == 200, marked.text[:200]
    assert (await _row(api, s["coach_phone"], s["direct"]))["unread"] == 1
    assert (await _row(api, s["player_phone"], s["direct"]))["unread"] == 0
    reread = await api.get(f"/v1/threads/{s['direct']}/messages", headers=s["coach_phone"])
    assert reread.status_code == 200
    last_id = reread.json()["messages"][0]["id"]
    moved = await api.put(f"/v1/threads/{s['direct']}/read-position", headers=s["coach_phone"], json={"throughMessageId": last_id})
    assert moved.status_code == 204, moved.text[:200]
    assert (await _row(api, s["coach_phone"], s["direct"]))["unread"] == 0
    marked = await api.put(f"/v1/threads/{s['direct']}/unread", headers=s["coach_phone"], json={"unread": True})
    assert marked.status_code == 200
    cleared = await api.put(f"/v1/threads/{s['direct']}/unread", headers=s["coach_phone"], json={"unread": False})
    assert cleared.status_code == 200
    assert (await _row(api, s["coach_phone"], s["direct"]))["unread"] == 0


async def test_hide_direct_returns_on_new_message(api: httpx.AsyncClient) -> None:
    s = await _setup(api)
    hidden = await api.post(f"/v1/threads/{s['direct']}/hide", headers=_once(s["coach_phone"]), json={})
    assert hidden.status_code == 204, hidden.text[:200]
    assert await _row(api, s["coach_phone"], s["direct"]) is None
    assert await _row(api, s["player_phone"], s["direct"]) is not None
    said = await api.post(f"/v1/threads/{s['direct']}/messages", headers=_once(s["player_phone"]), json={"body": "Hello again"})
    assert said.status_code == 201, said.text[:200]
    back = await _row(api, s["coach_phone"], s["direct"])
    assert back is not None and (back["unread"], back["lastMessage"]) == (1, "Hello again")


async def test_hide_group_keeps_mute_and_returns_for_hider_only(api: httpx.AsyncClient) -> None:
    s = await _setup(api)
    assert (await api.put(f"/v1/threads/{s['group']}/muted", headers=s["player_phone"], json={"muted": True})).status_code == 200
    assert (await api.post(f"/v1/threads/{s['group']}/hide", headers=_once(s["player_phone"]), json={})).status_code in (200, 204)
    assert await _row(api, s["player_phone"], s["group"]) is None
    assert await _row(api, s["coach_phone"], s["group"]) is not None
    said = await api.post(f"/v1/threads/{s['group']}/messages", headers=_once(s["coach_phone"]), json={"body": "Back again"})
    assert said.status_code == 201, said.text[:200]
    back = await _row(api, s["player_phone"], s["group"])
    assert back is not None and (back["muted"], back["lastMessage"]) == (True, "Back again")


async def test_hidden_group_stays_hidden_without_new_message(api: httpx.AsyncClient) -> None:
    s = await _setup(api)
    assert (await api.post(f"/v1/threads/{s['group']}/hide", headers=_once(s["player_phone"]), json={})).status_code in (200, 204)
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '2 days', ends_at = now() + interval '2 days' + interval '1 hour'")
    assert await _row(api, s["player_phone"], s["group"]) is None
    said = await api.post(f"/v1/threads/{s['group']}/messages", headers=_once(s["coach_phone"]), json={"body": "New dates"})
    assert said.status_code == 201, said.text[:200]
    back = await _row(api, s["player_phone"], s["group"])
    assert back is not None and back["swipeLeft"] == "delete"


async def test_hidden_group_returns_on_targeted_line(api: httpx.AsyncClient) -> None:
    s = await _setup(api)
    assert (await api.post(f"/v1/threads/{s['group']}/hide", headers=_once(s["player_phone"]), json={})).status_code in (200, 204)
    assert await _row(api, s["player_phone"], s["group"]) is None
    [session] = await db.db.query(
        "SELECT id FROM sessions WHERE offering_id = (SELECT id FROM offerings WHERE provider_id = $1 ORDER BY created_at LIMIT 1) ORDER BY starts_at LIMIT 1",
        [s["coach"]["providerId"]],
    )
    moved = await api.post(f"/v1/coach/sessions/{session['id']}/move", headers=_once(s["coach_phone"]), json={"startTime": "19:30"})
    assert moved.status_code == 200, moved.text[:200]
    back = await _row(api, s["player_phone"], s["group"])
    assert back is not None
