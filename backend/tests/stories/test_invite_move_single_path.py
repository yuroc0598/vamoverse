import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money, people


async def _world(api: httpx.AsyncClient) -> dict:
    teacher, coach = await people.coach()
    made = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["cash"], audience="all", startTime="09:00")
    session = await people.session_id(made["offering"]["id"])
    maya = await world.player("Maya Chen")
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(maya), json={"code": code["code"]})
    assert joined.status_code in (200, 201), joined.text[:300]
    maya_id = await people.player_id(maya["userId"])
    invited = await api.post(f"/v1/coach/sessions/{session}/invites", headers=coach, json={"playerId": maya_id})
    assert invited.status_code == 201, invited.text[:300]
    opened = await api.post("/v1/threads", headers=await on_the_phone(maya), json={"userId": teacher["userId"]})
    assert opened.status_code in (200, 201), opened.text[:300]
    moved = await api.post(f"/v1/coach/sessions/{session}/move", headers=coach, json={"startTime": "10:30"})
    assert moved.status_code == 200, moved.text[:300]
    return {"teacher": teacher, "coach": coach, "maya": maya, "session": session, "booking": invited.json()["bookingId"], "thread": opened.json()["threadId"]}


async def _buttons(api: httpx.AsyncClient, headers: dict, thread: str, kind: str) -> dict:
    rooms = await api.get("/v1/threads", headers=headers)
    assert rooms.status_code == 200, rooms.text[:200]
    for room in [thread] + [t["id"] for t in rooms.json()["items"] if t["id"] != thread]:
        seen = await api.get(f"/v1/threads/{room}/messages", headers=headers)
        assert seen.status_code == 200, seen.text[:200]
        found = [(m.get("update") or {}) for m in seen.json()["messages"] if (m.get("update") or {}).get("kind") == kind]
        if found:
            return {"action": (found[0]["action"] or {}).get("label"), "second": (found[0]["secondAction"] or {}).get("label")}
    raise AssertionError(kind)


async def _cards(api: httpx.AsyncClient, headers: dict) -> list[str]:
    todo = await api.get("/v1/todo", headers=headers)
    assert todo.status_code == 200, todo.text[:200]
    return [card["kind"] for card in todo.json()["cards"]]


async def test_pending_invite_hides_move_answers(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya = await on_the_phone(w["maya"])
    assert await _cards(api, maya) == ["invite"]


async def test_invite_detail_carries_the_move_ask_as_context(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    detail = await api.get(f"/v1/bookings/{w['booking']}", headers=await on_the_phone(w["maya"]))
    assert detail.status_code == 200, detail.text[:200]
    body = detail.json()
    assert body["change"]["state"] == "pending"
    assert "10:30" in body["moveAsk"]["text"]
    assert "from " in body["moveAsk"]["text"] and " to " in body["moveAsk"]["text"]


async def test_accept_settles_the_change_with_no_second_answer(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya = await on_the_phone(w["maya"])
    accepted = await api.post(f"/v1/bookings/{w['booking']}/accept-invite", headers=maya, json={"method": "cash"})
    assert accepted.status_code == 200, accepted.text[:300]
    assert "move_ok" not in await _cards(api, maya)
    detail = await api.get(f"/v1/bookings/{w['booking']}", headers=maya)
    assert detail.json()["change"]["state"] == "accepted"
    assert detail.json()["moveAsk"] is None


async def test_decline_invite_keeps_move_controls_gone(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya = await on_the_phone(w["maya"])
    declined = await api.post(f"/v1/bookings/{w['booking']}/decline-invite", headers=maya, json={})
    assert declined.status_code == 200, declined.text[:300]
    assert "move_ok" not in await _cards(api, maya)


async def test_move_alerts_skip_the_invitee_but_reach_bookers(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    made = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["cash"], audience="all", startTime="09:00")
    session = await people.session_id(made["offering"]["id"])
    maya = await world.player("Maya Chen")
    dave = await world.player("Dave Kim")
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(maya), json={"code": code["code"]})
    assert joined.status_code in (200, 201), joined.text[:300]
    invited = await api.post(f"/v1/coach/sessions/{session}/invites", headers=coach, json={"playerId": await people.player_id(maya["userId"])})
    assert invited.status_code == 201, invited.text[:300]
    await people.book(api, dave, session, method="cash")
    moved = await api.post(f"/v1/coach/sessions/{session}/move", headers=coach, json={"startTime": "10:30"})
    assert moved.status_code == 200, moved.text[:300]
    assert await money.notes(maya["userId"], "session.moved") == []
    assert len(await money.notes(dave["userId"], "session.moved")) == 1


async def test_later_move_after_accept_pends_with_one_answer(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya = await on_the_phone(w["maya"])
    accepted = await api.post(f"/v1/bookings/{w['booking']}/accept-invite", headers=maya, json={"method": "cash"})
    assert accepted.status_code == 200, accepted.text[:300]
    moved = await api.post(f"/v1/coach/sessions/{w['session']}/move", headers=w["coach"], json={"startTime": "11:30"})
    assert moved.status_code == 200, moved.text[:300]
    assert await _buttons(api, maya, w["thread"], "booking_moved") == {"action": "OK", "second": "Can’t make it"}
    assert [c for c in await _cards(api, maya) if c == "move_ok"] == ["move_ok"]
    detail = await api.get(f"/v1/bookings/{w['booking']}", headers=maya)
    assert detail.json()["change"]["state"] == "pending"
    assert "11:30" in detail.json()["moveAsk"]["text"]
