from __future__ import annotations

import pytest

from app.core import db
from app.core.errors import AppError
from app.core.ids import new_id
from app.domains.events.service import family as family_svc
from app.domains.events.service.signups.records import reg_past_months
from app.domains.events.signup_schemas import NewRegistration
from tests import world


async def _register_as(parent, event_id: str, option_id: str, name: str, birth_year: int) -> str:
    junior = await world.junior(parent, name, birth_year)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    wish = NewRegistration.model_validate({"optionId": option_id, "playerId": junior["id"], "photoConsent": True})
    placed = await family_svc.register_family(db.db, parent, event_id, wish, new_id("ord"), None)
    return placed["registration"]["id"]


async def test_past_registrations_take_a_range_and_name_their_months(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    assert teacher["providerId"] is not None
    older = await world.camp(teacher, audience="all")
    newer = await world.camp(teacher, audience="all", title="Winter Camp")
    await _register_as(parent, older["event"]["id"], older["options"][0]["id"], "Noah", 2016)
    await _register_as(parent, newer["event"]["id"], newer["options"][0]["id"], "Leo", 2017)
    [first] = await db.db.query("SELECT min(starts_at) AS at FROM event_days WHERE event_id = $1", [older["event"]["id"]])
    await db.db.query(
        "UPDATE event_days SET starts_at = starts_at + ('2026-11-20T17:00:00+00:00'::timestamptz - $2::timestamptz),"
        " ends_at = ends_at + ('2026-11-20T17:00:00+00:00'::timestamptz - $2::timestamptz) WHERE event_id = $1",
        [older["event"]["id"], first["at"]],
    )
    [first] = await db.db.query("SELECT min(starts_at) AS at FROM event_days WHERE event_id = $1", [newer["event"]["id"]])
    await db.db.query(
        "UPDATE event_days SET starts_at = starts_at + ('2026-12-10T17:00:00+00:00'::timestamptz - $2::timestamptz),"
        " ends_at = ends_at + ('2026-12-10T17:00:00+00:00'::timestamptz - $2::timestamptz) WHERE event_id = $1",
        [newer["event"]["id"], first["at"]],
    )

    everything = await family_svc.list_mine(db.db, parent, "past")
    assert sorted(r["playerName"] for r in everything) == ["Leo Kim", "Noah Kim"]
    december = await family_svc.list_mine(db.db, parent, "past", "2026-12-01", "2026-12-31")
    assert [r["playerName"] for r in december] == ["Leo Kim"]
    assert await family_svc.list_mine(db.db, parent, "upcoming") == []
    assert await reg_past_months(db.db, parent) == [
        {"year": 2026, "month": 12, "count": 1},
        {"year": 2026, "month": 11, "count": 1},
    ]
    with pytest.raises(AppError, match="after the last day"):
        await family_svc.list_mine(db.db, parent, "past", "2026-12-31", "2026-12-01")
