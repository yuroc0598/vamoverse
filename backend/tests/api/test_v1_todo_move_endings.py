from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.service.move_expire import expire_now
from app.domains.bookings.service.move_sweep import expire_open_moves
from app.domains.chat.service.threads import direct_thread
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_todo_moves import _ask_change, _thread, _verified_coach


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _booked_private(api: httpx.AsyncClient, teacher: dict, parent: dict) -> tuple[str, str]:
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": row["id"]})
    assert made.status_code == 201, made.text[:300]
    return made.json()["booking"]["id"], row["id"]


async def _done(api: httpx.AsyncClient, phone: dict[str, str], item_id: str) -> dict:
    thread = await _thread(api, phone, done=True)
    found = [i for i in thread["done"] if i["id"] == item_id]
    assert len(found) == 1, [i["id"] for i in thread["done"]]
    return found[0]


async def test_coach_retract_keeps_both_sides(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Keep")
    _, session_id = await _booked_private(api, teacher, parent)
    change_id = await _ask_change(api, teacher, session_id)
    coach = await on_the_phone(teacher)
    card = (await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach)).json()
    kept = await api.post(f"/v1/coach/move-requests/{change_id}/retract", headers=_new(coach), json={"version": card["version"]})
    assert kept.status_code == 200, kept.text[:300]
    mine = await _done(api, coach, f"move_ask:{change_id}")
    assert mine["outcome"].startswith("You kept ") and mine["outcome"].endswith(".")
    theirs = await _done(api, await on_the_phone(parent), f"move_request:{change_id}")
    assert theirs["outcome"].startswith("Alex kept ") and theirs["outcome"].endswith(".")


async def test_expired_move_ends_both_sides(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Old")
    phone = await on_the_phone(parent)
    _, session_id = await _booked_private(api, teacher, parent)
    change_id = await _ask_change(api, teacher, session_id)
    card = (await api.get(f"/v1/move-requests/{change_id}", headers=phone)).json()
    [player] = [p["playerId"] for p in card["players"] if "answer" in p["allowed"]]
    await db.db.query("UPDATE move_changes SET answer_by = now() - interval '1 hour' WHERE id = $1", [change_id])
    late = await api.post(
        f"/v1/move-requests/{change_id}/answers", headers=_new(phone), json={"version": card["version"], "answers": [{"playerId": player, "choice": "yes"}]}
    )
    assert late.status_code == 409, late.text[:300]
    mine = await _done(api, phone, f"move_request:{change_id}")
    assert mine["outcome"].startswith("No answer in time. It stays at ")
    theirs = await _done(api, await on_the_phone(teacher), f"move_ask:{change_id}")
    assert theirs["outcome"].startswith("No answer in time. It stays at ")


async def test_cancelled_lesson_ends_move_both_sides(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Gone")
    phone = await on_the_phone(parent)
    booking_id, session_id = await _booked_private(api, teacher, parent)
    change_id = await _ask_change(api, teacher, session_id)
    gone = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=_new(phone), json={})
    assert gone.status_code == 200, gone.text[:300]
    mine = await _done(api, phone, f"move_request:{change_id}")
    assert mine["outcome"] == "This lesson was cancelled. Nothing changed."
    theirs = await _done(api, await on_the_phone(teacher), f"move_ask:{change_id}")
    assert theirs["outcome"] == "This lesson was cancelled. Nothing changed."


async def test_coach_decline_writes_family_asker_line(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    coach = await on_the_phone(teacher)
    parent = await world.player("Maya Ask")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, startDate=world.in_days(6), repeatWeekdays=[1, 3])
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": row["id"]})
    bid = made.json()["booking"]["id"]
    targets = (await api.get(f"/v1/bookings/{bid}/move-targets", headers=phone)).json()
    asked = await api.post(
        f"/v1/bookings/{bid}/move-requests",
        headers=_new(phone),
        json={"version": targets["version"], "time": targets["times"][0]["ref"], "reasonKey": "work_school", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:300]
    change_id = asked.json()["changeId"]
    thread = await _thread(api, coach)
    [item] = [i for i in thread["open"] if i["id"] == f"move_ask:{change_id}"]
    decline = next(a for a in item["actions"] if a["key"] == "decline")
    done = await api.post(decline["request"]["path"], headers=_new(coach), json=decline["request"]["body"])
    assert done.status_code == 200, done.text[:300]
    mine = await _done(api, phone, f"move_request:{change_id}")
    assert mine["outcome"].startswith("Alex declined. It stays at ")


async def test_expired_replaces_accepters_line(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent_a = await world.player("Maya Yes")
    parent_b = await world.player("Dave Late")
    kid_a = await world.junior(parent_a, "Noah Yes", 2016)
    kid_b = await world.junior(parent_b, "Leo Late", 2016)
    phone_a = await on_the_phone(parent_a)
    phone_b = await on_the_phone(parent_b)
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all")
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    for phone, kid in ((phone_a, kid_a), (phone_b, kid_b)):
        made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": row["id"], "playerIds": [kid["id"]]})
        assert made.status_code == 201, made.text[:300]
    change_id = await _ask_change(api, teacher, row["id"], if_declined=None)
    seen_a = (await api.get(f"/v1/move-requests/{change_id}", headers=phone_a)).json()
    yes = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=_new(phone_a),
        json={"version": seen_a["version"], "answers": [{"playerId": kid_a["id"], "choice": "yes"}]},
    )
    assert yes.status_code == 200, yes.text[:300]
    await db.db.query("UPDATE move_changes SET answer_by = now() - interval '1 hour' WHERE id = $1", [change_id])
    seen_b = (await api.get(f"/v1/move-requests/{change_id}", headers=phone_b)).json()
    late = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=_new(phone_b),
        json={"version": seen_b["version"], "answers": [{"playerId": kid_b["id"], "choice": "yes"}]},
    )
    assert late.status_code == 409, late.text[:300]
    mine = await _done(api, phone_a, f"move_request:{change_id}:{kid_a['id']}")
    assert mine["outcome"].startswith("You accepted. It stays at ")
    thread_a = await _thread(api, phone_a, done=True)
    assert [i["id"] for i in thread_a["done"] if i["id"].startswith(f"move_request:{change_id}")] == [f"move_request:{change_id}:{kid_a['id']}"]
    theirs = await _done(api, phone_b, f"move_request:{change_id}")
    assert theirs["outcome"].startswith("No answer in time. It stays at ")
    coach = await _done(api, await on_the_phone(teacher), f"move_ask:{change_id}")
    assert coach["outcome"].startswith("No answer in time. It stays at ")


async def _messages(thread_id: str) -> int:
    [row] = await db.db.query("SELECT COUNT(*) AS n FROM messages WHERE conversation_id = $1", [thread_id])
    return row["n"]


async def test_sweep_expires_untouched_request(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Idle")
    phone = await on_the_phone(parent)
    _, session_id = await _booked_private(api, teacher, parent)
    change_id = await _ask_change(api, teacher, session_id)
    await db.db.query("UPDATE move_changes SET answer_by = now() - interval '1 hour' WHERE id = $1", [change_id])
    thread_id = await direct_thread(db.db, teacher["providerId"], parent["userId"])
    before = await _messages(thread_id)
    assert await expire_open_moves(db.db) >= 1
    mine = await _done(api, phone, f"move_request:{change_id}")
    assert mine["outcome"].startswith("No answer in time. It stays at ")
    coach = await on_the_phone(teacher)
    theirs = await _done(api, coach, f"move_ask:{change_id}")
    assert theirs["outcome"].startswith("No answer in time. It stays at ")
    assert await _messages(thread_id) > before
    assert await expire_open_moves(db.db) == 0
    await _done(api, phone, f"move_request:{change_id}")
    await _done(api, coach, f"move_ask:{change_id}")


async def test_expire_now_twice_posts_once(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Twice")
    phone = await on_the_phone(parent)
    _, session_id = await _booked_private(api, teacher, parent)
    change_id = await _ask_change(api, teacher, session_id)
    await db.db.query("UPDATE move_changes SET answer_by = now() - interval '1 hour' WHERE id = $1", [change_id])
    assert await expire_open_moves(db.db) >= 1
    thread_id = await direct_thread(db.db, teacher["providerId"], parent["userId"])
    chat = await _messages(thread_id)
    mine = await _done(api, phone, f"move_request:{change_id}")
    await expire_now(db.db, change_id)
    assert await _messages(thread_id) == chat
    again = await _done(api, phone, f"move_request:{change_id}")
    assert again["outcome"] == mine["outcome"]


async def test_expire_now_skips_answered_request(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Answered")
    phone = await on_the_phone(parent)
    _, session_id = await _booked_private(api, teacher, parent)
    change_id = await _ask_change(api, teacher, session_id)
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=phone)).json()
    [player] = [p["playerId"] for p in seen["players"] if "answer" in p["allowed"]]
    yes = await api.post(
        f"/v1/move-requests/{change_id}/answers", headers=_new(phone), json={"version": seen["version"], "answers": [{"playerId": player, "choice": "yes"}]}
    )
    assert yes.status_code == 200, yes.text[:300]
    await db.db.query("UPDATE move_changes SET answer_by = now() - interval '1 hour' WHERE id = $1", [change_id])
    thread_id = await direct_thread(db.db, teacher["providerId"], parent["userId"])
    chat = await _messages(thread_id)
    fresh = await expire_now(db.db, change_id)
    assert fresh["state"] == "applied"
    assert await _messages(thread_id) == chat
    thread = await _thread(api, phone, done=True)
    assert [i["id"] for i in thread["done"] if i["id"].startswith(f"move_request:{change_id}")] == [f"move_request:{change_id}:{player}"]
