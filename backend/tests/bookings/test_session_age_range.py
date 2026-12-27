from __future__ import annotations

from datetime import UTC, datetime

import pytest

from app.core import clock, db
from app.core.errors import AppError
from app.domains.accounts.family_schemas import NewJunior
from app.domains.accounts.service.guardians import add_junior
from app.domains.accounts.service.players import check_junior_birth, display_age, get_player
from app.domains.bookings.service.eligibility import check_eligibility
from app.domains.events.service.eligibility import eligibility_for
from app.domains.find.service.fit import fit
from app.domains.schedule.service.sessions import get_session
from tests import world


def _year() -> int:
    return world.current_year()


async def _ranged_session(teacher, parent, title: str, low: int, high: int, start: str | None = None) -> str:
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    extra = {"startDate": start} if start else {}
    lesson = await world.lesson(teacher, audience="all", capacity=10, title=title, age_min=low, age_max=high, **extra)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    return row["id"]


async def _junior(parent, name: str, birth_year: int):
    junior = await world.junior(parent, name, birth_year)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    return junior


async def test_taylor_too_old_for_little_aces_then_taken(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    aces = await _ranged_session(teacher, parent, "Little Aces", 6, 9)
    dev = await _ranged_session(teacher, parent, "Junior Development", 10, 14, world.in_days(3))
    taylor = await _junior(parent, "Taylor", _year() - 10)
    with pytest.raises(AppError) as refused:
        await world.booked(parent, aces, playerIds=[taylor["id"]])
    assert str(refused.value) == "Taylor is too old for this class."
    placed = await world.booked(parent, dev, playerIds=[taylor["id"]])
    assert placed["booking"]["status"] == "confirmed"


async def test_one_year_off_on_both_sides(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    aces = await _ranged_session(teacher, parent, "Little Aces", 6, 9)
    young = await _junior(parent, "Young", _year() - 5)
    with pytest.raises(AppError) as refused:
        await world.booked(parent, aces, playerIds=[young["id"]])
    assert str(refused.value) == "Young is too young for this class."
    low = await _junior(parent, "Low", _year() - 6)
    assert (await world.booked(parent, aces, playerIds=[low["id"]]))["booking"]["status"] == "confirmed"
    high = await _junior(parent, "High", _year() - 9)
    assert (await world.booked(parent, aces, playerIds=[high["id"]]))["booking"]["status"] == "confirmed"
    old = await _junior(parent, "Old", _year() - 10)
    with pytest.raises(AppError) as refused:
        await world.booked(parent, aces, playerIds=[old["id"]])
    assert str(refused.value) == "Old is too old for this class."


async def test_age_flips_on_jan_first(database: db.Db) -> None:
    assert display_age({"birthYear": 2016}, "2026-12-31") == 10
    assert display_age({"birthYear": 2016}, "2027-01-01") == 11
    assert display_age({"birthDate": "2016-12-15", "birthYear": None}, "2026-06-01") == 10
    assert display_age({"birthDate": None, "birthYear": None}, "2026-06-01") is None
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    clock.pin(datetime(2026, 12, 31, 12, 0, tzinfo=UTC))
    aces = await _ranged_session(teacher, parent, "Little Aces", 6, 9)
    kid = await _junior(parent, "Kid", 2017)
    assert (await world.booked(parent, aces, playerIds=[kid["id"]]))["booking"]["status"] == "confirmed"
    clock.pin(datetime(2027, 1, 1, 12, 0, tzinfo=UTC))
    aces = await _ranged_session(teacher, parent, "Little Aces", 6, 9)
    kid = await _junior(parent, "Kiddo", 2017)
    with pytest.raises(AppError) as refused:
        await world.booked(parent, aces, playerIds=[kid["id"]])
    assert str(refused.value) == "Kiddo is too old for this class."


async def test_find_says_what_signup_says(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    aces = await _ranged_session(teacher, parent, "Little Aces", 6, 9)
    session = await get_session(db.db, aces)
    assert session is not None
    old = await _junior(parent, "Old", _year() - 10)
    old_player = await get_player(db.db, old["id"])
    assert old_player is not None
    assert await fit(db.db, session, old_player) == "no"
    with pytest.raises(AppError):
        await world.booked(parent, aces, playerIds=[old["id"]])
    takes = await _junior(parent, "Takes", _year() - 8)
    takes_player = await get_player(db.db, takes["id"])
    assert takes_player is not None
    assert await fit(db.db, session, takes_player) == "fits"
    assert (await world.booked(parent, aces, playerIds=[takes["id"]]))["booking"]["status"] == "confirmed"


async def test_camp_uses_the_birth_year(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    junior = await add_junior(db.db, parent, NewJunior.model_validate({"displayName": "Taylor", "birthDate": "2016-12-15", "guardianConsent": True}), None)
    limits = {"audience": "juniors", "gender": None, "levelSystem": None, "levelTiers": [], "ageMin": 10, "ageMax": 14}
    options = {"age_on_date": "2026-06-01", "seats_left": 5, "is_open": True, "already_registered": False}
    seen = eligibility_for(limits, junior, options=options)
    assert (seen["eligible"], seen["reason"]) == (True, None)


async def test_junior_birth_years(database: db.Db) -> None:
    year = _year()
    with pytest.raises(AppError) as young:
        check_junior_birth(None, year)
    assert str(young.value) == "The child must be at least 1."
    with pytest.raises(AppError) as dated:
        check_junior_birth(f"{year}-06-01", None)
    assert str(dated.value) == "The child must be at least 1."
    with pytest.raises(AppError) as adult:
        check_junior_birth(None, year - 18)
    assert str(adult.value) == "Players 18 and older should make their own account."
    with pytest.raises(AppError) as future:
        check_junior_birth(f"{year + 1}-01-01", None)
    assert str(future.value) == "Birth date is in the future."
    check_junior_birth(None, year - 17)
    check_junior_birth(None, year - 1)


async def test_eighteen_plus_has_no_upper_end_and_an_unknown_year_is_said(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    teens_up = await _ranged_session(teacher, parent, "Ten and up", 10, 18)
    adults = await _ranged_session(teacher, parent, "Adults", 18, 18, world.in_days(3))
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [parent["userId"]])
    session, grown = await get_session(db.db, teens_up), await get_player(db.db, parent["playerId"])
    evening = await get_session(db.db, adults)
    assert session is not None and evening is not None and grown is not None
    assert check_eligibility(session, {**grown, "birthYear": _year() - 40})["ok"]
    assert check_eligibility(session, {**grown, "birthDate": None, "birthYear": None})["ok"]
    assert check_eligibility(evening, {**grown, "birthDate": None, "birthYear": None})["ok"]
    child = await get_player(db.db, (await _junior(parent, "Noah", _year() - 12))["id"])
    assert child is not None
    assert check_eligibility(session, child)["ok"]
    assert check_eligibility(evening, child) == {"ok": False, "reason": "This session is for adults."}
    unknown = check_eligibility(session, {**child, "birthDate": None, "birthYear": None})
    assert unknown == {"ok": False, "reason": "Noah needs a birth year on their profile to book this class."}


async def test_camp_takes_unknown_adults_as_grown(database: db.Db) -> None:
    adult = {"guardianUserId": None, "gender": None, "displayName": "Rosa Diaz", "birthDate": None, "birthYear": None}
    limits = {"audience": "all", "gender": None, "levelSystem": None, "levelTiers": [], "ageMin": 18, "ageMax": 99}
    options = {"age_on_date": "2026-06-01", "seats_left": 5, "is_open": True, "already_registered": False}
    assert eligibility_for(limits, adult, options=options)["eligible"] is True
    narrow = {"audience": "all", "gender": None, "levelSystem": None, "levelTiers": [], "ageMin": 10, "ageMax": 14}
    refused = eligibility_for(narrow, adult, options=options)
    assert (refused["eligible"], refused["reason"]) == (False, "too_old")


async def test_camp_names_a_missing_birth_year(database: db.Db) -> None:
    child = {"guardianUserId": "usr_x", "gender": None, "displayName": "Noah Kim", "birthDate": None, "birthYear": None}
    limits = {"audience": "juniors", "gender": None, "levelSystem": None, "levelTiers": [], "ageMin": 6, "ageMax": 9}
    options = {"age_on_date": "2026-06-01", "seats_left": 5, "is_open": True, "already_registered": False}
    seen = eligibility_for(limits, child, options=options)
    assert seen["message"] == "Noah needs a birth year on their profile to sign up for this camp."
    division = eligibility_for(limits, child, options={**options, "what": "division"})
    assert division["message"] == "Noah needs a birth year on their profile to sign up for this tournament."
