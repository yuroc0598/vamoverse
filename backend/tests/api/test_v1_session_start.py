from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _repeating(mode: str) -> tuple:
    coach = await world.coach("Coach Start")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    player = await world.player("Pia Start")
    made = await world.lesson(coach, kind="group", capacity=8, priceCents=0, audience="adults", repeat_weekdays=[2], end_date=world.in_days(30))
    offering_id = made["offering"]["id"]
    await db.db.query("UPDATE offerings SET chat_mode = $1 WHERE id = $2", [mode, offering_id])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    await world.booked(player, session["id"])
    return coach, player, offering_id, session["id"]


async def _thread_of(thread_id: str) -> dict:
    [row] = await db.db.query("SELECT session_id FROM conversations WHERE id = $1", [thread_id])
    return row


async def test_one_chat_opens_series_from_session(api: httpx.AsyncClient) -> None:
    coach, player, _offering_id, session_id = await _repeating("one")
    opened = await api.post("/v1/threads", headers=_new(await on_the_phone(coach)), json={"sessionId": session_id})
    assert opened.status_code == 201, opened.text[:200]
    assert (await _thread_of(opened.json()["threadId"]))["session_id"] is None
    again = await api.post("/v1/threads", headers=_new(await on_the_phone(player)), json={"sessionId": session_id})
    assert again.status_code == 201, again.text[:200]
    assert again.json()["threadId"] == opened.json()["threadId"]


async def test_dates_still_open_that_date(api: httpx.AsyncClient) -> None:
    coach, _player, _offering_id, session_id = await _repeating("dates")
    opened = await api.post("/v1/threads", headers=_new(await on_the_phone(coach)), json={"sessionId": session_id})
    assert opened.status_code == 201, opened.text[:200]
    assert (await _thread_of(opened.json()["threadId"]))["session_id"] == session_id
