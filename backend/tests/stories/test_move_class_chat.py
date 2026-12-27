from app.core import db
from app.domains.bookings.service.move_cards import get_move_cards
from tests import world


async def test_class_chat_reader_without_players_sees_dates_and_counts(database: db.Db) -> None:
    teacher = await world.coach("Alex Class")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Class")
    noah = await world.junior(parent, "Noah Class", 2015)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    outsider = await world.player("Erin Outside")
    group = await world.lesson(teacher, audience="all", capacity=8, title="Clinic eight")
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    [change] = await database.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, answer_by)"
        " VALUES ('chg_classchat', 'class', 'coach', $1, $2, now() + interval '1 day') RETURNING id",
        [teacher["userId"], teacher["providerId"]],
    )
    await database.query(
        "INSERT INTO move_dates (id, change_id, session_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at)"
        " VALUES ('mdt_classchat', $1, $2, '{time}', now() + interval '2 days', now() + interval '2 days 1 hour',"
        " now() + interval '3 days', now() + interval '3 days 1 hour')",
        [change["id"], srow["id"]],
    )
    await database.query("INSERT INTO move_answers (change_id, player_id, family_user_id) VALUES ($1, $2, $3)", [change["id"], noah["id"], parent["userId"]])
    cards = await get_move_cards(database, [change["id"]], outsider["userId"])
    card = cards[change["id"]]
    assert len(card["dates"]) == 1 and card["dates"][0]["bookings"] == []
    assert card["players"] == []
    assert card["counts"]["total"] == 1
    mine = await get_move_cards(database, [change["id"]], parent["userId"])
    assert len(mine[change["id"]]["dates"][0]["bookings"]) == 1
    coach = await get_move_cards(database, [change["id"]], teacher["userId"])
    assert coach[change["id"]]["counts"]["total"] == 1
