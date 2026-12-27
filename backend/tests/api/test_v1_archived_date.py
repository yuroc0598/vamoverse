from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal

THREADS = "/v1/threads"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _class_chat(api: httpx.AsyncClient):
    teacher = await world.coach("Coach Old")
    made = await world.lesson(teacher, repeat_weekdays=[2], end_date=world.in_days(30))
    await db.db.query("UPDATE offerings SET chat_mode = 'dates' WHERE id = $1", [made["offering"]["id"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [made["offering"]["id"]])
    family = await world.player("Pam Old")
    await world.booked(family, session["id"])
    opened = await api.post(THREADS, headers=_new(await on_the_phone(family)), json={"sessionId": session["id"]})
    assert opened.status_code == 201, opened.text[:200]
    return teacher, family, made["offering"]["id"], session["id"], opened.json()["threadId"]


async def test_archived_date_refuses_writes(api: httpx.AsyncClient) -> None:
    teacher, family, offering_id, session_id, thread_id = await _class_chat(api)
    coach, phone = await on_the_phone(teacher), await on_the_phone(family)
    said = await api.post(f"{THREADS}/{thread_id}/messages", headers=_new(phone), json={"body": "see you"})
    assert said.status_code == 201, said.text[:200]
    asked = await api.post(f"{THREADS}/{thread_id}/messages", headers=_new(coach), json={"body": "welcome"})
    assert asked.status_code == 201, asked.text[:200]
    await db.db.query("UPDATE offerings SET archive_after_weeks = 2 WHERE id = $1", [offering_id])
    await db.db.query("UPDATE sessions SET starts_at = now() - make_interval(days => 30) WHERE id = $1", [session_id])
    late = await api.post(f"{THREADS}/{thread_id}/messages", headers=_new(phone), json={"body": "late"})
    assert refusal(late) == (403, "forbidden", "archived")
    edit = await api.patch(f"{THREADS}/{thread_id}/messages/{said.json()['id']}", headers=_new(phone), json={"body": "late edit"})
    assert edit.status_code == 403, edit.text[:200]
    react = await api.put(f"{THREADS}/{thread_id}/messages/{asked.json()['id']}/reaction", headers=_new(phone), json={"emoji": "❤️"})
    assert react.status_code == 403, react.text[:200]
    seen = await api.get(f"{THREADS}/{thread_id}/messages", headers=coach)
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json()["thread"]["cantSend"] is not None
    by_id = {m["id"]: m for m in seen.json()["messages"]}
    assert set(by_id[asked.json()["id"]]["can"].values()) == {False}
    assert by_id[said.json()["id"]]["can"] == {"quote": False, "react": False, "edit": False, "delete": False, "pin": False, "report": True}
    await db.db.query("UPDATE offerings SET archive_after_weeks = NULL WHERE id = $1", [offering_id])
    back = await api.post(f"{THREADS}/{thread_id}/messages", headers=_new(phone), json={"body": "back"})
    assert back.status_code == 201, back.text[:200]
