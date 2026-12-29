import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def _moved(api: httpx.AsyncClient) -> dict:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    maya = await world.player("Maya Chen")
    lesson = await world.lesson(teacher, kind="private", title="Private", capacity=1, priceCents=9000, methods=["cash"], audience="all")
    session = await help.session_id(lesson["offering"]["id"])
    booking = (await help.book(api, maya, session, method="cash"))["booking"]
    moved = await api.post(f"/v1/coach/sessions/{session}/move", headers=coach, json={"startTime": "20:30"})
    assert moved.status_code == 200, moved.text[:300]
    tid = (await api.post("/v1/threads", headers=await on_the_phone(maya), json={"providerId": teacher["providerId"]})).json()["threadId"]
    return {"teacher": teacher, "coach": coach, "maya": maya, "booking": booking, "thread": tid}


async def _buttons(api: httpx.AsyncClient, headers, thread_id: str) -> dict:
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=headers)
    assert seen.status_code == 200, seen.text[:300]
    [found] = [m for m in seen.json()["messages"] if (m.get("update") or {}).get("kind") == "booking_moved"]
    return {"action": (found["update"]["action"] or {}).get("label"), "second": (found["update"]["secondAction"] or {}).get("label")}


async def _threads(api: httpx.AsyncClient, headers) -> list:
    return (await api.get("/v1/threads", headers=headers)).json()["items"]


async def test_moved_lesson_dots_while_pending(api: httpx.AsyncClient) -> None:
    found = await _moved(api)
    assert next(t for t in await _threads(api, await on_the_phone(found["maya"])) if t["id"] == found["thread"])["needsAction"] is True


async def test_moved_lesson_clears_after_decline(api: httpx.AsyncClient) -> None:
    found = await _moved(api)
    maya = await on_the_phone(found["maya"])
    assert (await api.post(f"/v1/bookings/{found['booking']['id']}/decline-change", headers=maya, json={})).status_code == 200
    assert next(t for t in await _threads(api, maya) if t["id"] == found["thread"])["needsAction"] is False
    assert await _buttons(api, maya, found["thread"]) == {"action": "View booking", "second": None}


async def test_moved_lesson_clears_after_cancel(api: httpx.AsyncClient) -> None:
    found = await _moved(api)
    maya = await on_the_phone(found["maya"])
    assert (await api.post(f"/v1/bookings/{found['booking']['id']}/cancel", headers=maya, json={})).status_code == 200
    assert next(t for t in await _threads(api, maya) if t["id"] == found["thread"])["needsAction"] is False
    assert await _buttons(api, maya, found["thread"]) == {"action": "View booking", "second": None}


async def test_moved_lesson_clears_after_accept(api: httpx.AsyncClient) -> None:
    found = await _moved(api)
    maya = await on_the_phone(found["maya"])
    assert (await api.post(f"/v1/bookings/{found['booking']['id']}/accept-change", headers=maya, json={})).status_code == 200
    assert next(t for t in await _threads(api, maya) if t["id"] == found["thread"])["needsAction"] is False
    assert await _buttons(api, maya, found["thread"]) == {"action": "View booking", "second": None}


async def test_moved_lesson_shows_ok_while_pending(api: httpx.AsyncClient) -> None:
    found = await _moved(api)
    assert await _buttons(api, await on_the_phone(found["maya"]), found["thread"]) == {"action": "OK", "second": "Can’t make it"}
