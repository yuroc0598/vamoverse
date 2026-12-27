from __future__ import annotations

import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.accounts.service.players import get_player
from app.domains.find.service.fit import fit
from app.domains.schedule.schemas import UpdateSession
from app.domains.schedule.service import session_edit as edit_svc
from app.domains.schedule.service.sessions import get_session
from tests import world


def _year() -> int:
    return world.current_year()


async def _lesson(teacher, **changes):
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    lesson = await world.lesson(teacher, audience="all", capacity=10, **changes)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    return lesson["offering"]["id"], row["id"]


async def _junior(parent, name: str, birth_year: int):
    junior = await world.junior(parent, name, birth_year)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    return junior


async def test_level_and_ages_apply_to_one_date(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    offering_id, session_id = await _lesson(teacher, title="Saturday Match Play")
    done = await edit_svc.update_session_flow(
        teacher["providerId"], session_id, UpdateSession(level_system="ntrp", level_min=3.0, level_max=4.0, age_min=10, age_max=14)
    )
    assert (done["session"]["levelSystem"], done["session"]["ageMin"], done["session"]["ageMax"]) == ("ntrp", 10, 14)
    [offering] = await db.db.query("SELECT level_system AS system, age_min AS amin FROM offerings WHERE id = $1", [offering_id])
    assert (offering["system"], offering["amin"]) == (None, None)
    [row] = await db.db.query("SELECT level_system AS system, level_min AS lmin, age_min AS amin FROM sessions WHERE id = $1", [session_id])
    assert (row["system"], float(row["lmin"]), row["amin"]) == ("ntrp", 3.0, 10)


async def test_clearing_goes_back_to_the_class(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    _offering_id, session_id = await _lesson(teacher, title="Saturday Match Play", level_system="ntrp", level_min=2.0, level_max=5.0)
    await edit_svc.update_session_flow(teacher["providerId"], session_id, UpdateSession(level_min=3.0, age_min=10, age_max=14))
    session = await get_session(db.db, session_id)
    assert session is not None
    assert (session["levelMin"], session["levelSystem"], session["ageMin"]) == (3.0, "ntrp", 10)
    await edit_svc.update_session_flow(teacher["providerId"], session_id, UpdateSession(level_min=None, age_min=None, age_max=None))
    session = await get_session(db.db, session_id)
    assert session is not None
    assert (session["levelMin"], session["ageMin"], session["ageMax"]) == (2.0, None, None)


async def test_effective_range_is_checked(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    _, session_id = await _lesson(teacher, title="Saturday Match Play")
    with pytest.raises(AppError) as flipped:
        await edit_svc.update_session_flow(teacher["providerId"], session_id, UpdateSession(age_min=14, age_max=10))
    assert str(flipped.value) == "Minimum age is above the maximum."
    with pytest.raises(AppError) as nosystem:
        await edit_svc.update_session_flow(teacher["providerId"], session_id, UpdateSession(level_min=3.0))
    assert str(nosystem.value) == "Choose a rating system for the level range."
    _, ranged_id = await _lesson(teacher, title="Ranged", level_system="ntrp", level_min=2.0, level_max=5.0)
    done = await edit_svc.update_session_flow(teacher["providerId"], ranged_id, UpdateSession(level_min=3.0))
    assert done["session"]["levelMin"] == 3.0


async def test_booking_uses_the_date_range_and_keeps_booked(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    _, session_id = await _lesson(teacher, title="Saturday Match Play")
    young = await _junior(parent, "Young", _year() - 8)
    assert (await world.booked(parent, session_id, playerIds=[young["id"]]))["booking"]["status"] == "confirmed"
    await edit_svc.update_session_flow(teacher["providerId"], session_id, UpdateSession(age_min=10, age_max=14))
    [kept] = await db.db.query("SELECT status FROM bookings WHERE player_id = $1 AND session_id = $2", [young["id"], session_id])
    assert kept["status"] == "confirmed"
    taylor = await _junior(parent, "Taylor", _year() - 10)
    assert (await world.booked(parent, session_id, playerIds=[taylor["id"]]))["booking"]["status"] == "confirmed"
    old = await _junior(parent, "Old", _year() - 15)
    with pytest.raises(AppError) as refused:
        await world.booked(parent, session_id, playerIds=[old["id"]])
    assert str(refused.value) == "Old is too old for this class."
    session = await get_session(db.db, session_id)
    assert session is not None
    old_player = await get_player(db.db, old["id"])
    assert old_player is not None
    assert await fit(db.db, session, old_player) == "no"


async def test_second_edit_checks_against_the_date_values(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    _, session_id = await _lesson(teacher, title="Saturday Match Play", age_min=2, age_max=5)
    await edit_svc.update_session_flow(teacher["providerId"], session_id, UpdateSession(age_min=5, age_max=8))
    done = await edit_svc.update_session_flow(teacher["providerId"], session_id, UpdateSession(age_min=6))
    assert (done["session"]["ageMin"], done["session"]["ageMax"]) == (6, 8)
    with pytest.raises(AppError) as flipped:
        await edit_svc.update_session_flow(teacher["providerId"], session_id, UpdateSession(age_min=9))
    assert str(flipped.value) == "Minimum age is above the maximum."
