from __future__ import annotations

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from app.core import db
from app.core.errors import AppError
from tests import world

LA = ZoneInfo("America/Los_Angeles")


async def test_past_deadline_stops_signup_in_camp_time(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET timezone = 'America/Los_Angeles', safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Rosa Diaz")
    kid = await world.junior(parent, "Noah", 2016)
    past = (datetime.now(LA) - timedelta(hours=1)).isoformat()
    camp = await world.camp(teacher, title="Closed Camp", audience="all", signup_deadline=past)
    with pytest.raises(AppError) as closed:
        await world.registered(parent, camp, playerId=kid["id"])
    assert str(closed.value) == "Sign-ups have closed."
    assert closed.value.details.get("reason") == "deadline_passed"


async def test_future_deadline_allows_signup_whatever_the_offset(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET timezone = 'America/Los_Angeles', safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Rosa Diaz")
    kid = await world.junior(parent, "Noah", 2016)
    ahead = (datetime.now(LA) + timedelta(hours=1)).isoformat()
    camp = await world.camp(teacher, title="Open Camp", audience="all", signup_deadline=ahead)
    placed = await world.registered(parent, camp, playerId=kid["id"])
    assert placed["registration"]["status"] == "confirmed"
    utc = await world.camp(
        teacher, title="UTC Camp", audience="all", signup_deadline=(datetime.now(LA) + timedelta(days=1)).astimezone(ZoneInfo("UTC")).isoformat()
    )
    placed_utc = await world.registered(parent, utc, playerId=kid["id"])
    assert placed_utc["registration"]["status"] == "confirmed"


async def test_removed_minimum_age_lets_everybody_in(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET timezone = 'America/Los_Angeles', safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Rosa Diaz")
    kid = await world.junior(parent, "Noah", world.current_year() - 8)
    camp = await world.camp(teacher, title="Tall Camp", audience="all", age_min=10)
    with pytest.raises(AppError):
        await world.registered(parent, camp, playerId=kid["id"])
    await db.db.query("UPDATE events SET age_min = NULL WHERE id = $1", [camp["event"]["id"]])
    placed = await world.registered(parent, camp, playerId=kid["id"])
    assert placed["registration"]["status"] == "confirmed"
