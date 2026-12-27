from __future__ import annotations

from app.core import db
from app.domains.bookings.service.move_cards import get_move_cards
from tests import world


async def _class_change(database: db.Db) -> tuple[dict, dict, dict, dict, dict, str]:
    teacher = await world.coach("Alex Scope")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    dave = await world.player("Dave Scope")
    amy = await world.player("Amy Scope")
    noah = await world.junior(dave, "Noah Scope", 2015)
    leo = await world.junior(dave, "Leo Scope", 2017)
    max = await world.junior(amy, "Max Scope", 2016)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"], max["id"]]])
    group = await world.lesson(teacher, audience="all", capacity=8, title="Clinic eight", priceCents=2500, methods=["cash"])
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await world.booked(dave, srow["id"], playerIds=[noah["id"], leo["id"]])
    await world.booked(amy, srow["id"], playerIds=[max["id"]])
    [row] = await database.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, answer_by)"
        " VALUES ('chg_scope1', 'class', 'coach', $1, $2, now() + interval '1 day') RETURNING id",
        [teacher["userId"], teacher["providerId"]],
    )
    await database.query(
        "INSERT INTO move_dates (id, change_id, session_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at)"
        " VALUES ('mdt_scope1', $1, $2, '{time}', now() + interval '2 days', now() + interval '2 days 1 hour',"
        " now() + interval '3 days', now() + interval '3 days 1 hour')",
        [row["id"], srow["id"]],
    )
    for kid, parent in ((noah, dave), (leo, dave), (max, amy)):
        await database.query("INSERT INTO move_answers (change_id, player_id, family_user_id) VALUES ($1, $2, $3)", [row["id"], kid["id"], parent["userId"]])
    return teacher, dave, amy, noah, leo, row["id"]


async def test_coach_class_sees_everyone_unscoped(database: db.Db) -> None:
    teacher, dave, amy, _, _, change_id = await _class_change(database)
    [card] = (await get_move_cards(database, [change_id], teacher["userId"])).values()
    assert sorted(p["playerId"] for p in card["players"]) == sorted(
        [r["id"] for r in await db.db.query("SELECT id FROM players WHERE guardian_user_id IN ($1, $2)", [dave["userId"], amy["userId"]])]
    )
    assert card["counts"] == {"accepted": 0, "declined": 0, "pending": 3, "total": 3}


async def test_coach_private_sees_only_that_family(database: db.Db) -> None:
    teacher, dave, amy, _, _, change_id = await _class_change(database)
    [card] = (await get_move_cards(database, [change_id], teacher["userId"], amy["userId"])).values()
    [max] = await db.db.query("SELECT id FROM players WHERE guardian_user_id = $1", [amy["userId"]])
    assert [p["playerId"] for p in card["players"]] == [max["id"]]
    assert card["counts"] == {"accepted": 0, "declined": 0, "pending": 1, "total": 1}
    assert dave["userId"] not in str(card["players"])


async def test_scoped_coach_sees_two_kid_family(database: db.Db) -> None:
    teacher, dave, _, _, _, change_id = await _class_change(database)
    [card] = (await get_move_cards(database, [change_id], teacher["userId"], dave["userId"])).values()
    kids = await db.db.query("SELECT id FROM players WHERE guardian_user_id = $1", [dave["userId"]])
    assert sorted(p["playerId"] for p in card["players"]) == sorted(k["id"] for k in kids)
    assert card["counts"] == {"accepted": 0, "declined": 0, "pending": 2, "total": 2}


async def test_family_view_ignores_scope(database: db.Db) -> None:
    teacher, dave, amy, _, _, change_id = await _class_change(database)
    plain = (await get_move_cards(database, [change_id], amy["userId"])).get(change_id)
    scoped = (await get_move_cards(database, [change_id], amy["userId"], dave["userId"])).get(change_id)
    assert plain is not None and scoped is not None
    assert [p["playerId"] for p in plain["players"]] == [p["playerId"] for p in scoped["players"]]
    assert plain["counts"] == scoped["counts"] == {"accepted": 0, "declined": 0, "pending": 3, "total": 3}
    _ = teacher
