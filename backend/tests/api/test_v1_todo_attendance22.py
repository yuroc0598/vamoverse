from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _verified_coach():
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera' WHERE id = $1", [teacher["providerId"]])
    return teacher


async def _ended_group(api: httpx.AsyncClient, teacher, parents: list[dict], day: int) -> str:
    lesson = await world.lesson(teacher, kind="group", capacity=6, priceCents=9000, methods=["venmo"], startDate=world.in_days(day))
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    for parent in parents:
        phone = await on_the_phone(parent)
        made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": row["id"], "method": "venmo"})
        assert made.status_code == 201, made.text[:300]
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [row["id"]])
    return row["id"]


async def _thread(api: httpx.AsyncClient, phone: dict[str, str], done: bool = False) -> dict:
    query = "?includeDone=true" if done else ""
    answer = await api.get(f"/v1/todo/thread{query}", headers=phone)
    assert answer.status_code == 200, answer.text[:300]
    return answer.json()


async def _save(api: httpx.AsyncClient, coach: dict[str, str], session_id: str, absent: list[str], version: str | None = None) -> httpx.Response:
    body: dict = {"absentPlayerIds": absent}
    if version is not None:
        body["version"] = version
    return await api.post(f"/v1/coach/sessions/{session_id}/everyone-came", headers=_new(coach), json=body)


async def test_all_here_lands_in_done_without_stale_sentence(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya All")
    session_id = await _ended_group(api, teacher, [parent], 2)
    coach = await on_the_phone(teacher)
    marked = await _save(api, coach, session_id, [])
    assert marked.status_code == 200, marked.text[:300]
    full = await _thread(api, coach, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"attendance:{session_id}"]
    assert finished["outcome"] == "Saved attendance · everyone came"
    assert "isn't marked yet" not in (finished["detail"] or "")
    [save] = [a for a in finished["actions"] if a["key"] == "save"]
    assert save["request"]["method"] == "POST" and save["request"]["body"]["version"]


async def test_one_absent_lands_in_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya One")
    other = await world.player("Leo One")
    session_id = await _ended_group(api, teacher, [parent, other], 3)
    coach = await on_the_phone(teacher)
    thread = await _thread(api, coach)
    [item] = [i for i in thread["open"] if i["id"] == f"attendance:{session_id}"]
    [gone] = [p["playerId"] for p in item["attendance"]["players"] if p["name"] == "Leo One"]
    marked = await _save(api, coach, session_id, [gone], item["attendance"]["version"])
    assert marked.status_code == 200, marked.text[:300]
    full = await _thread(api, coach, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"attendance:{session_id}"]
    assert finished["outcome"] == "Saved attendance · 1 of 2 came"
    assert "isn't marked yet" not in (finished["detail"] or "")


async def test_all_absent_lands_in_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya None")
    other = await world.player("Leo None")
    session_id = await _ended_group(api, teacher, [parent, other], 4)
    coach = await on_the_phone(teacher)
    thread = await _thread(api, coach)
    [item] = [i for i in thread["open"] if i["id"] == f"attendance:{session_id}"]
    absent = [p["playerId"] for p in item["attendance"]["players"]]
    assert len(absent) == 2
    marked = await _save(api, coach, session_id, absent, item["attendance"]["version"])
    assert marked.status_code == 200, marked.text[:300]
    full = await _thread(api, coach, done=True)
    assert [i for i in full["open"] if i["id"] == f"attendance:{session_id}"] == []
    [finished] = [i for i in full["done"] if i["id"] == f"attendance:{session_id}"]
    assert finished["outcome"] == "Saved attendance · 0 of 2 came"
    assert "isn't marked yet" not in (finished["detail"] or "")


async def test_done_entry_can_change_attendance(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Fix")
    session_id = await _ended_group(api, teacher, [parent], 5)
    coach = await on_the_phone(teacher)
    thread = await _thread(api, coach)
    [item] = [i for i in thread["open"] if i["id"] == f"attendance:{session_id}"]
    [pid] = [p["playerId"] for p in item["attendance"]["players"]]
    marked = await _save(api, coach, session_id, [pid], item["attendance"]["version"])
    assert marked.status_code == 200, marked.text[:300]
    full = await _thread(api, coach, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"attendance:{session_id}"]
    assert finished["outcome"] == "Saved attendance · 0 of 1 came"
    [save] = [a for a in finished["actions"] if a["key"] == "save"]
    fixed = await api.post(save["request"]["path"], headers=_new(coach), json={**save["request"]["body"], "absentPlayerIds": []})
    assert fixed.status_code == 200, fixed.text[:300]
    again = await _thread(api, coach, done=True)
    [updated] = [i for i in again["done"] if i["id"] == f"attendance:{session_id}"]
    assert updated["outcome"] == "Saved attendance · everyone came"
