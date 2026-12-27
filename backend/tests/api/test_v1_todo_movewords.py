from datetime import UTC, datetime
from uuid import uuid4

import httpx

from app.core import db
from app.domains.todo.service.move_done import cant_make_it_outcome
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_todo_moves import _ask_change, _thread, _verified_coach


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _move_now(api: httpx.AsyncClient, teacher, session_id: str, start_time: str = "19:00") -> None:
    coach = await on_the_phone(teacher)
    glimpse = await api.post("/v1/coach/move-preview", headers=coach, json={"wish": {"sessionId": session_id, "startTime": start_time}})
    assert glimpse.status_code == 200, glimpse.text[:300]
    moved = await api.post(
        "/v1/coach/move-now",
        headers=_new(coach),
        json={"wish": {"sessionId": session_id, "startTime": start_time}, "version": glimpse.json()["version"], "reasonKey": "court_availability"},
    )
    assert moved.status_code == 200, moved.text[:400]


async def test_moved_card_words(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Dave Move")
    kid = await world.junior(parent, "Noah Move", 2016)
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all", title="Junior Development (10–14)")
    session_id = await _session_id(lesson["offering"]["id"])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "playerIds": [kid["id"]]})
    assert made.status_code == 201, made.text[:300]
    await _move_now(api, teacher, session_id)
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["kind"] == "move_ok"]
    assert (item["titleMain"], item["titleFor"], item["title"]) == ("Junior Development", "for Noah", "Junior Development for Noah")
    assert item["detail"].startswith("Alex moved Noah’s Junior Development (10–14).")
    assert item["rule"] == "Noah keeps the spot. If the new time doesn’t work, cancelling is free until it starts."
    assert "dueKind" not in item
    cant = next(a for a in item["actions"] if a["key"] == "cant")
    assert cant["path"] == f"/moves/{item['change']['changeId']}/cant-make-it?player={kid['id']}&from=/messages/todo"


async def test_move_request_rule(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Rule")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1)
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"])})
    assert made.status_code == 201, made.text[:300]
    change_id = await _ask_change(api, teacher, await _session_id(lesson["offering"]["id"]))
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"move_request:{change_id}"]
    assert item["rule"].startswith("Free to cancel until ") and item["rule"].endswith(".")


async def test_cant_make_it_lands_in_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Dave Cant")
    kid = await world.junior(parent, "Leo Cant", 2016)
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all", title="Junior Development (10–14)")
    session_id = await _session_id(lesson["offering"]["id"])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "playerIds": [kid["id"]]})
    assert made.status_code == 201, made.text[:300]
    await _move_now(api, teacher, session_id)
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["kind"] == "move_ok"]
    off = await api.post(
        f"/v1/move-requests/{item['change']['changeId']}/cant-make-it",
        headers=_new(phone),
        json={"version": item["change"]["version"], "playerIds": [kid["id"]]},
    )
    assert off.status_code == 200, off.text[:300]
    full = await _thread(api, phone, done=True)
    assert not [i for i in full["open"] if i["kind"] == "move_ok"]
    [finished] = [i for i in full["done"] if i["id"] == item["id"]]
    assert finished["outcome"].startswith("You cancelled. Alex moved this class from ")


def test_cant_outcome_noun_per_kind() -> None:
    old_start = datetime(2026, 12, 2, 0, 0, tzinfo=UTC)
    old_end = datetime(2026, 12, 2, 1, 30, tzinfo=UTC)

    def card_for(kind: str) -> dict:
        first = {"kind": kind, "timezone": "America/Los_Angeles", "changes": ["time"], "old": {"startsAt": old_start, "endsAt": old_end, "place": ""}}
        return {"person": {"name": "Alex Rivera"}, "r6": {"change": {"changeId": "c1", "dates": [first]}}}

    assert cant_make_it_outcome({"changeId": "c1"}, card_for("group")) == "You cancelled. Alex moved this class from Tue, Dec 1 · 4–5:30 PM."
    assert cant_make_it_outcome({"changeId": "c1"}, card_for("camp")) == "You cancelled. Alex moved this camp day from Tue, Dec 1 · 4–5:30 PM."


async def test_moved_after_ask_has_no_deadline(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Dave AskFirst")
    kid = await world.junior(parent, "Noah AskFirst", 2016)
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all", title="Junior Development (10–14)")
    session_id = await _session_id(lesson["offering"]["id"])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "playerIds": [kid["id"]]})
    assert made.status_code == 201, made.text[:300]
    change_id = await _ask_change(api, teacher, session_id, if_declined=None)
    coach = await on_the_phone(teacher)
    seen = await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach)
    assert seen.status_code == 200, seen.text[:300]
    now = await api.post(f"/v1/coach/move-requests/{change_id}/move-now", headers=_new(coach), json={"version": seen.json()["version"], "seenAnswered": 0})
    assert now.status_code == 200, now.text[:400]
    thread = await _thread(api, phone)
    assert not [i for i in thread["open"] if i["kind"] == "move_request"]
    [item] = [i for i in thread["open"] if i["kind"] == "move_ok"]
    assert item["dueAt"] is None and "dueKind" not in item
    assert item["change"]["answerBy"] is None
