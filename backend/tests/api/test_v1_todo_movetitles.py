from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_todo_moves import _ask_change, _thread, _verified_coach


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def test_parent_reads_for_child(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Dave Move")
    kid = await world.junior(parent, "Noah Move", 2016)
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all", title="Junior Development (10–14)")
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"]), "playerIds": [kid["id"]]})
    assert made.status_code == 201, made.text[:300]
    change_id = await _ask_change(api, teacher, await _session_id(lesson["offering"]["id"]), if_declined=None)
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"move_request:{change_id}"]
    assert item["titleMain"] == "Junior Development"
    assert item["titleFor"] == "for Noah"
    assert item["title"] == "Junior Development"


async def test_player_reads_with_coach(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Self")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1)
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"])})
    assert made.status_code == 201, made.text[:300]
    change_id = await _ask_change(api, teacher, await _session_id(lesson["offering"]["id"]))
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"move_request:{change_id}"]
    assert item["titleFor"] == "with Alex"


async def test_coach_reads_for_asker(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    coach = await on_the_phone(teacher)
    parent = await world.player("Maya Ask")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, startDate=world.in_days(6), repeatWeekdays=[1, 3])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"])})
    bid = made.json()["booking"]["id"]
    targets = (await api.get(f"/v1/bookings/{bid}/move-targets", headers=phone)).json()
    asked = await api.post(
        f"/v1/bookings/{bid}/move-requests",
        headers=_new(phone),
        json={"version": targets["version"], "time": targets["times"][0]["ref"], "reasonKey": "work_school", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:300]
    thread = await _thread(api, coach)
    [item] = [i for i in thread["open"] if i["id"] == f"move_ask:{asked.json()['changeId']}"]
    assert item["titleMain"] == "Clinic"
    assert item["titleFor"] == "for Maya"


async def test_family_ask_is_no_task_of_its_own(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Own")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, startDate=world.in_days(6), repeatWeekdays=[1, 3])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"])})
    bid = made.json()["booking"]["id"]
    targets = (await api.get(f"/v1/bookings/{bid}/move-targets", headers=phone)).json()
    asked = await api.post(
        f"/v1/bookings/{bid}/move-requests",
        headers=_new(phone),
        json={"version": targets["version"], "time": targets["times"][0]["ref"], "reasonKey": "work_school", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:300]
    thread = await _thread(api, phone)
    assert [i["id"] for i in thread["open"] if asked.json()["changeId"] in i["id"]] == []
