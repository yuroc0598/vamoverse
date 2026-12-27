from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _private_session(coach: dict) -> str:
    lesson = await world.lesson(coach, kind="private", title="Solo Hour", capacity=1, priceCents=0)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled'", [lesson["offering"]["id"]])
    return session["id"]


async def _seen(api: httpx.AsyncClient, phone: dict[str, str], session_id: str) -> bool:
    found = (await api.get("/v1/search", headers=phone, params={"q": "Solo Hour"})).json()
    return any(card["sessionId"] == session_id for card in found["sessions"])


async def test_taken_private_lesson_leaves_find(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    maya = await world.player("Maya Chen")
    stranger = await world.player("Sam Okafor")
    session_id = await _private_session(teacher)
    stranger_phone, maya_phone = await on_the_phone(stranger), await on_the_phone(maya)
    assert await _seen(api, stranger_phone, session_id)
    made = await api.post("/v1/bookings", headers={**maya_phone, "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id, "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    assert not await _seen(api, stranger_phone, session_id)
    assert not await _seen(api, maya_phone, session_id)


async def test_open_private_lesson_stays_in_find(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    stranger = await world.player("Sam Okafor")
    session_id = await _private_session(teacher)
    assert await _seen(api, await on_the_phone(stranger), session_id)
