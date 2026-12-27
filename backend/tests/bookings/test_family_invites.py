from __future__ import annotations

import pytest

from app.core import db
from app.core.errors import AppError
from app.core.ids import new_id
from app.domains.bookings.service import family_invites as invites_svc
from app.domains.events.service.family import register_family
from app.domains.events.signup_schemas import NewRegistration
from tests import world


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _junior(parent, name: str, birth_year: int):
    junior = await world.junior(parent, name, birth_year)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    return junior


async def test_known_children_lists_only_what_the_coach_knows(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, audience="all", capacity=10)
    session_id = await _session_id(group["offering"]["id"])
    noah = await _junior(parent, "Noah", 2016)
    leo = await _junior(parent, "Leo", 2017)
    mia = await _junior(parent, "Mia", 2015)
    zoe = await _junior(parent, "Zoe", 2012)
    await world.booked(parent, session_id, playerIds=[noah["id"]])
    placed = await world.booked(parent, session_id, playerIds=[leo["id"]])
    await db.db.query("UPDATE bookings SET status = 'waitlisted', waitlisted_at = now() WHERE id = $1", [placed["booking"]["id"]])
    camp = await world.camp(teacher, audience="all")
    wish = NewRegistration.model_validate({"optionId": camp["options"][0]["id"], "playerId": zoe["id"], "photoConsent": True})
    await register_family(db.db, parent, camp["event"]["id"], wish, new_id("ord"), None)

    seen = await invites_svc.known_children(db.db, teacher["providerId"], parent["userId"])
    assert [(c["playerId"], c["firstName"]) for c in seen] == [(zoe["id"], "Zoe"), (noah["id"], "Noah"), (leo["id"], "Leo")]
    assert all(c["name"] for c in seen)
    assert mia["id"] not in [c["playerId"] for c in seen]
    assert await invites_svc.known_children(db.db, teacher["providerId"], (await world.player("Kate Lin"))["userId"]) == []


async def test_invite_children_invites_several_at_once_or_none(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    assert teacher["providerId"] is not None
    first = await world.lesson(teacher, audience="all", capacity=10)
    next_lesson = await world.lesson(teacher, audience="all", capacity=10, title="Clinic next")
    third = await world.lesson(teacher, audience="all", capacity=10, title="Clinic third")
    first_id = await _session_id(first["offering"]["id"])
    next_id = await _session_id(next_lesson["offering"]["id"])
    third_id = await _session_id(third["offering"]["id"])
    noah = await _junior(parent, "Noah", 2016)
    leo = await _junior(parent, "Leo", 2017)
    await world.booked(parent, first_id, playerIds=[noah["id"]])
    await world.booked(parent, first_id, playerIds=[leo["id"]])

    done = await invites_svc.invite_children(db.db, teacher["providerId"], next_id, [noah["id"], leo["id"]])
    assert [(d["playerId"], d["status"]) for d in done] == [(noah["id"], "invited"), (leo["id"], "invited")]
    again = await invites_svc.invite_children(db.db, teacher["providerId"], next_id, [noah["id"]])
    assert again == [{"playerId": noah["id"], "bookingId": done[0]["bookingId"], "status": "invited"}]
    with pytest.raises(AppError, match="already on this session"):
        await invites_svc.invite_children(db.db, teacher["providerId"], first_id, [noah["id"]])
    with pytest.raises(AppError, match="Student not found"):
        await invites_svc.invite_children(db.db, teacher["providerId"], third_id, [leo["id"], "ply_missing"])
    rows = await db.db.query("SELECT count(*) AS n FROM bookings WHERE session_id = $1", [third_id])
    assert rows[0]["n"] == 0
    with pytest.raises(AppError, match="at least one child"):
        await invites_svc.invite_children(db.db, teacher["providerId"], next_id, [])
