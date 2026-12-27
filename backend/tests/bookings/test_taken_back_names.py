from __future__ import annotations

from typing import Any

from app.core import db
from app.core.db import tx
from app.core.ids import new_id
from app.domains.bookings.repo import lesson_requests as lesson_repo
from app.domains.bookings.service import lesson_requests as lesson_svc
from app.domains.bookings.service import requests as req_svc
from tests import world


async def _coach() -> Any:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'coach' WHERE id = $1", [teacher["providerId"]])
    return teacher


async def _title(kind: str, user_id: str) -> str:
    [note] = await db.db.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = $2 ORDER BY created_at DESC LIMIT 1", [user_id, kind])
    return note["title"]


async def test_child_lesson_take_back_names_the_parent(database: db.Db) -> None:
    teacher = await _coach()
    parent = await world.player("Priya Shah")
    junior = await world.junior(parent, "Lily Shah", 2023)
    rid = new_id("lrq")
    await db.db.query(lesson_repo.INSERT, [rid, teacher["providerId"], junior["id"], parent["userId"], "private"])
    card = await lesson_svc.read_lesson_card(db.db, rid, "family")
    await lesson_svc.take_back_request(db.db, rid, card["version"])
    assert await _title("lesson.taken_back", teacher["userId"]) == "Priya took this request back"


async def test_own_lesson_take_back_names_the_player(database: db.Db) -> None:
    teacher = await _coach()
    maya = await world.player("Maya Move")
    rid = new_id("lrq")
    await db.db.query(lesson_repo.INSERT, [rid, teacher["providerId"], maya["playerId"], maya["userId"], "private"])
    card = await lesson_svc.read_lesson_card(db.db, rid, "family")
    await lesson_svc.take_back_request(db.db, rid, card["version"])
    assert await _title("lesson.taken_back", teacher["userId"]) == "Maya took this request back"


async def test_child_class_take_back_names_the_parent(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, levelSystem="utr", levelMin=6, levelMax=8, priceCents=4500, methods=["venmo"], capacity=8, audience="all")
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    parent = await world.player("Priya Shah")
    junior = await world.junior(parent, "Lily Shah", 2023)
    made = await world.booked(parent, srow["id"], playerIds=[junior["id"]], method="venmo")
    bid = made["booking"]["id"]
    await db.db.query("UPDATE bookings SET status = 'requested' WHERE id = $1", [bid])
    async with tx() as t:
        assert await req_svc.close_request_as_taken_back(t, bid) is True
    assert await _title("join.taken_back", teacher["userId"]) == "Priya took the request back"
