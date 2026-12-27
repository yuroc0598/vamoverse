from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _series(coach: dict) -> dict:
    return await world.lesson(coach, kind="group", capacity=8, priceCents=0, startTime="18:00", repeat_weekdays=[2], end_date=world.in_days(30))


async def _row(api: httpx.AsyncClient, me: dict, thread_id: str) -> str:
    listed = (await api.get("/v1/threads", headers=await on_the_phone(me))).json()
    [row] = [t for t in listed["items"] if t["id"] == thread_id]
    return row["lastMessage"]


async def test_chat_mode_preview_fills_coach(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Alex Mode")
    made = await _series(coach)
    offering_id = made["offering"]["id"]
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    member = await world.player("May Member")
    await world.booked(member, session["id"])
    changed = await api.patch(f"/v1/coach/offerings/{offering_id}", headers=_new(await on_the_phone(coach)), json={"chat": "dates"})
    assert changed.status_code == 200, changed.text[:300]
    [series] = await db.db.query("SELECT id FROM conversations WHERE kind = 'offering' AND offering_id = $1 AND session_id IS NULL", [offering_id])
    assert await _row(api, coach, series["id"]) == "You changed this to one chat per date."
    assert await _row(api, member, series["id"]) == "Alex changed this to one chat per date."
    back = await api.patch(f"/v1/coach/offerings/{offering_id}", headers=_new(await on_the_phone(coach)), json={"chat": "one"})
    assert back.status_code == 200, back.text[:300]
    assert await _row(api, coach, series["id"]) == "You changed this to one chat for all dates. The chats of single dates are archived."
