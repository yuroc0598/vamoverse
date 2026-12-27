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


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _thread(api: httpx.AsyncClient, phone: dict[str, str], done: bool = False) -> dict:
    query = "?includeDone=true" if done else ""
    answer = await api.get(f"/v1/todo/thread{query}", headers=phone)
    assert answer.status_code == 200, answer.text[:300]
    return answer.json()


async def _ended_session(api: httpx.AsyncClient, teacher, parent: dict, day: int, methods: list[str] | None = None) -> tuple[str, str]:
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="group", capacity=6, priceCents=9000, methods=methods or ["venmo"], startDate=world.in_days(day))
    session_id = await _session_id(lesson["offering"]["id"])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "method": (methods or ["venmo"])[0]})
    assert made.status_code == 201, made.text[:300]
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session_id])
    return session_id, made.json()["booking"]["id"]


async def test_attendance_item_has_faces(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    junior = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET avatar_url = '/api/photos/leo.png' WHERE id = $1", [junior["id"]])
    await db.db.query("UPDATE users SET avatar_url = 'https://img.test/maya.png' WHERE id = $1", [parent["userId"]])
    first, _ = await _ended_session(api, teacher, parent, 2)
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all", priceCents=9000, methods=["venmo"], startDate=world.in_days(3))
    session_id = await _session_id(lesson["offering"]["id"])
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [junior["id"]])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "playerIds": [junior["id"]], "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session_id])
    thread = await _thread(api, await on_the_phone(teacher))
    [item] = [i for i in thread["open"] if i["id"] == f"attendance:{first}"]
    [second] = [i for i in thread["open"] if i["id"] == f"attendance:{session_id}"]
    assert item["attendance"]["version"] and second["attendance"]["version"]
    [solo] = item["attendance"]["players"]
    assert (solo["name"], solo["photoUrl"], solo["present"]) == ("Maya Chen", "https://img.test/maya.png", True)
    assert solo["playerId"] and solo["ifAbsent"] is None
    [kid] = second["attendance"]["players"]
    assert (kid["name"], kid["photoUrl"], kid["present"]) == ("Leo Kim", "/api/photos/leo.png", True)


async def test_attendance_names_what_comes_back(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    session_id, booking_id = await _ended_session(api, teacher, parent, 4)
    await db.db.query("UPDATE bookings SET no_show_fee_pct = 50 WHERE id = $1", [booking_id])
    phone = await on_the_phone(parent)
    sent = await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=_new(phone), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:300]
    thread = await _thread(api, await on_the_phone(teacher))
    [item] = [i for i in thread["open"] if i["id"] == f"attendance:{session_id}"]
    [solo] = item["attendance"]["players"]
    assert solo["present"] is True and solo["ifAbsent"] == {"text": solo["ifAbsent"]["text"]} and solo["ifAbsent"]["text"]


async def test_attendance_stays_in_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    session_id, _ = await _ended_session(api, teacher, parent, 5)
    coach = await on_the_phone(teacher)
    thread = await _thread(api, coach)
    [item] = [i for i in thread["open"] if i["id"] == f"attendance:{session_id}"]
    [action] = [a for a in item["actions"] if a["key"] == "all"]
    marked = await api.post(action["request"]["path"], headers=_new(coach), json=action["request"]["body"])
    assert marked.status_code == 200, marked.text[:300]
    full = await _thread(api, coach, done=True)
    assert [i for i in full["open"] if i["id"] == f"attendance:{session_id}"] == []
    [finished] = [i for i in full["done"] if i["id"] == f"attendance:{session_id}"]
    assert finished["outcome"] == "Saved attendance · everyone came"
    [solo] = finished["attendance"]["players"]
    assert (solo["name"], solo["present"]) == ("Maya Chen", True)


async def test_confirm_turns_report_into_paid(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"]), "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    booking_id = made.json()["booking"]["id"]
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"pay:{booking_id}"]
    [action] = [a for a in item["actions"] if a["key"] == "iPaid"]
    sent = await api.post(action["request"]["path"], headers=_new(phone), json=action["request"]["body"])
    assert sent.status_code == 200, sent.text[:300]
    reported = await _thread(api, phone, done=True)
    [waiting] = [i for i in reported["done"] if i["id"] == f"pay:{booking_id}"]
    assert waiting["outcome"] == "Reported $90 sent · waiting for Alex"
    marked = await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers=_new(await on_the_phone(teacher)), json={"method": "venmo"})
    assert marked.status_code == 200, marked.text[:300]
    full = await _thread(api, phone, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"pay:{booking_id}"]
    assert finished["outcome"] == "Paid Alex $90"
