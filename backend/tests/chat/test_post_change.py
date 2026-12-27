from app.core import db
from app.core.db import tx
from app.core.paging import PageRequest
from app.domains.chat.service.inbox import list_threads
from app.domains.chat.service.moves import post_change
from app.domains.chat.service.reading import list_messages
from app.domains.chat.service.threads import event_thread, offering_thread
from tests import world


async def _world(database: db.Db) -> tuple:
    teacher = await world.coach("Alex Move")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Move")
    noah = await world.junior(parent, "Noah Move", 2015)
    leo = await world.junior(parent, "Leo Move", 2017)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    lesson = await world.lesson(teacher, title="Movers", audience="juniors", capacity=6)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[noah["id"], leo["id"]], method="cash")
    return teacher, parent, noah, leo, lesson["offering"]["id"], session["id"]


async def _change(database: db.Db, teacher: dict, parent: dict, noah: dict, leo: dict, session_id: str, kind: str = "class", asked_by: str = "coach") -> str:
    asker_id = parent["userId"] if asked_by == "player" else teacher["userId"]
    [row] = await database.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, answer_by)"
        " VALUES ($1, $2, $3, $4, $5, now() + interval '1 day') RETURNING id",
        ["chg_mv1", kind, asked_by, asker_id, teacher["providerId"]],
    )
    await database.query(
        "INSERT INTO move_dates (id, change_id, session_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at)"
        " VALUES ('mdt_1', $1, $2, '{time}', date_trunc('day', now()) + interval '2 days 14 hours', date_trunc('day', now()) + interval '2 days 15 hours',"
        " date_trunc('day', now()) + interval '2 days 16 hours', date_trunc('day', now()) + interval '2 days 17 hours')",
        [row["id"], session_id],
    )
    await database.query(
        "INSERT INTO move_answers (change_id, player_id, family_user_id) VALUES ($1, $2, $4), ($1, $3, $4)",
        [row["id"], noah["id"], leo["id"], parent["userId"]],
    )
    return row["id"]


async def _bodies(database: db.Db, thread_id: str) -> list[tuple]:
    rows = await database.query(
        "SELECT audience, body FROM messages WHERE conversation_id = $1 AND update_kind IS DISTINCT FROM 'booking_confirmed' ORDER BY created_at, audience",
        [thread_id],
    )
    return [(r["audience"], r["body"]) for r in rows]


async def _repeating_class(database: db.Db) -> tuple:
    teacher = await world.coach("Alex Repeat")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Repeat")
    noah = await world.junior(parent, "Noah Repeat", 2015)
    leo = await world.junior(parent, "Leo Repeat", 2017)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    lesson = await world.lesson(teacher, title="Repeaters", audience="juniors", capacity=6, startTime="18:00", repeat_weekdays=[2], end_date=world.in_days(30))
    offering_id = lesson["offering"]["id"]
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    await world.booked(parent, session["id"], playerIds=[noah["id"]], method="cash")
    return teacher, parent, noah, leo, offering_id, session["id"]


async def test_a_repeating_class_with_a_chat_for_each_date_gets_the_line_there(database: db.Db) -> None:
    teacher, parent, noah, leo, offering_id, session_id = await _repeating_class(database)
    await database.query("UPDATE offerings SET chat_mode = 'dates' WHERE id = $1", [offering_id])
    out = await post_change(database, await _change(database, teacher, parent, noah, leo, session_id))
    assert len(out["chats"]) == 2
    [date_thread] = await database.query("SELECT id FROM conversations WHERE kind = 'offering' AND session_id = $1", [session_id])
    assert date_thread["id"] in out["chats"]
    bodies = [b for _, b in await _bodies(database, date_thread["id"])]
    assert bodies[0].startswith("You asked to move Repeaters from ")


async def test_a_repeating_class_with_one_chat_gets_the_line_where_people_see_it(database: db.Db) -> None:
    teacher, parent, noah, leo, offering_id, session_id = await _repeating_class(database)
    out = await post_change(database, await _change(database, teacher, parent, noah, leo, session_id))
    [series] = await database.query("SELECT id FROM conversations WHERE offering_id = $1 AND session_id IS NULL", [offering_id])
    assert series["id"] in out["chats"]
    bodies = [b for _, b in await _bodies(database, series["id"])]
    assert bodies[0].startswith("You asked to move Repeaters from ")
    in_dates = await database.query(
        "SELECT m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id"
        " WHERE c.offering_id = $1 AND c.session_id IS NOT NULL AND m.kind = 'update'",
        [offering_id],
    )
    assert [row["body"] for row in in_dates if "asked to move" in row["body"]] == []


async def test_post_change_ask_inside_transaction(database: db.Db) -> None:
    teacher, parent, noah, leo, offering_id, session_id = await _world(database)
    change_id = await _change(database, teacher, parent, noah, leo, session_id)
    async with tx() as t:
        out = await post_change(t, change_id)
    assert len(out["chats"]) == 2
    series_id = await offering_thread(database, teacher["providerId"], offering_id)
    assert series_id in out["chats"]
    series_bodies = [b for _, b in await _bodies(database, series_id)]
    assert series_bodies[0].startswith("You asked to move Movers from ")


async def test_post_change_ask_posts_private_and_class_lines(database: db.Db) -> None:
    teacher, parent, noah, leo, offering_id, session_id = await _world(database)
    change_id = await _change(database, teacher, parent, noah, leo, session_id)
    out = await post_change(database, change_id)
    assert len(out["chats"]) == 2
    series_id = await offering_thread(database, teacher["providerId"], offering_id)
    assert series_id in out["chats"]
    private_id = next(c for c in out["chats"] if c != series_id)
    [(coach_aud, coach_body), (others_aud, others_body)] = await _bodies(database, private_id)
    assert (coach_aud, others_aud) == ("coach", "others")
    assert coach_body.startswith("You asked to move Leo and Noah’s Movers from ") and " to " in coach_body and " on " in coach_body
    assert others_body.startswith("Alex asked to move Leo and Noah’s Movers from ") and " to " in others_body and " on " in others_body
    series_bodies = [b for _, b in await _bodies(database, series_id)]
    assert series_bodies[0].startswith("You asked to move Movers from ") and series_bodies[1].startswith("Alex asked to move Movers from ")


async def test_post_change_answer_posts_family_line(database: db.Db) -> None:
    teacher, parent, noah, leo, _offering_id, session_id = await _world(database)
    change_id = await _change(database, teacher, parent, noah, leo, session_id)
    await post_change(database, change_id)
    await database.query("UPDATE move_answers SET answer = 'no', answered_at = now() WHERE change_id = $1 AND player_id = $2", [change_id, noah["id"]])
    await database.query("UPDATE move_answers SET answer = 'yes', answered_at = now() WHERE change_id = $1 AND player_id = $2", [change_id, leo["id"]])
    out = await post_change(database, change_id)
    assert len(out["chats"]) == 1
    bodies = await _bodies(database, out["chats"][0])
    assert bodies[0][1].startswith("You asked to move Leo and Noah’s Movers from ")
    assert bodies[1][1].startswith("Alex asked to move Leo and Noah’s Movers from ")
    assert bodies[2:] == [
        ("coach", "Dave accepted for Leo and declined for Noah. Waiting for others."),
        ("others", "You accepted for Leo and declined for Noah. Waiting for others."),
    ]


async def test_post_change_kept_posts_kept_line(database: db.Db) -> None:
    teacher, parent, noah, leo, _offering_id, session_id = await _world(database)
    change_id = await _change(database, teacher, parent, noah, leo, session_id)
    await post_change(database, change_id)
    await database.query("UPDATE move_changes SET state = 'ended', end_reason = 'kept' WHERE id = $1", [change_id])
    out = await post_change(database, change_id)
    assert len(out["chats"]) == 1
    bodies = await _bodies(database, out["chats"][0])
    assert bodies[0][1].startswith("You asked to move Leo and Noah’s Movers from ")
    assert bodies[2][0] == "coach" and bodies[2][1].startswith("You kept ") and bodies[2][1].endswith(". Nothing changes.")
    assert bodies[3][0] == "others" and bodies[3][1].startswith("Alex kept ") and bodies[3][1].endswith(". Nothing changes.")


async def test_post_change_applied_posts_nothing(database: db.Db) -> None:
    teacher, parent, noah, leo, _offering_id, session_id = await _world(database)
    change_id = await _change(database, teacher, parent, noah, leo, session_id)
    await post_change(database, change_id)
    await database.query("UPDATE move_changes SET state = 'applied', applied_by = 'answers' WHERE id = $1", [change_id])
    assert await post_change(database, change_id) == {"chats": []}


async def test_post_change_coach_answer_posts_coach_line(database: db.Db) -> None:
    teacher, parent, noah, leo, _offering_id, session_id = await _world(database)
    change_id = await _change(database, teacher, parent, noah, leo, session_id, "one_on_one", "player")
    await post_change(database, change_id)
    await database.query("UPDATE move_changes SET coach_answer = 'yes' WHERE id = $1", [change_id])
    out = await post_change(database, change_id)
    assert len(out["chats"]) == 1
    bodies = await _bodies(database, out["chats"][0])
    assert bodies[0][1].startswith("Dave asked to move Leo and Noah’s private lesson from ")
    assert bodies[1][1].startswith("You asked to move Leo and Noah’s private lesson from ")
    assert bodies[2][0] == "coach" and bodies[2][1].startswith("You accepted the new time for Leo and Noah’s private lesson: ")
    assert bodies[2][1].endswith(". Waiting for others.")
    assert bodies[3][0] == "others" and bodies[3][1].startswith("Alex accepted the new time for Leo and Noah’s private lesson: ")
    assert bodies[3][1].endswith(". Waiting for others.")


async def test_post_change_told_posts_nothing(database: db.Db) -> None:
    teacher, parent, noah, leo, _offering_id, session_id = await _world(database)
    change_id = await _change(database, teacher, parent, noah, leo, session_id)
    await database.query("UPDATE move_answers SET answer = 'told' WHERE change_id = $1", [change_id])
    assert await post_change(database, change_id) == {"chats": []}


async def test_post_change_expired_posts_ended_line(database: db.Db) -> None:
    teacher, parent, noah, leo, _offering_id, session_id = await _world(database)
    change_id = await _change(database, teacher, parent, noah, leo, session_id)
    await post_change(database, change_id)
    await database.query("UPDATE move_changes SET state = 'ended', end_reason = 'expired' WHERE id = $1", [change_id])
    out = await post_change(database, change_id)
    assert len(out["chats"]) == 1
    bodies = await _bodies(database, out["chats"][0])
    assert bodies[2][1].startswith("No answer in time. It stays at ") and bodies[2][1].endswith(".")
    assert bodies[3][1] == bodies[2][1]


async def test_post_change_applied_answer_posts_answered_line(database: db.Db) -> None:
    teacher, parent, noah, _leo, _offering_id, session_id = await _world(database)
    change_id = await _change(database, teacher, parent, noah, _leo, session_id)
    await database.query("UPDATE move_changes SET state = 'applied', applied_by = 'move_now' WHERE id = $1", [change_id])
    await database.query("UPDATE move_answers SET answer = 'seen', answered_at = now() WHERE change_id = $1 AND player_id = $2", [change_id, noah["id"]])
    out = await post_change(database, change_id)
    assert len(out["chats"]) == 1
    [(coach_aud, coach_body), (others_aud, others_body)] = await _bodies(database, out["chats"][0])
    assert (coach_aud, others_aud) == ("coach", "others")
    assert coach_body == "Dave is OK with the new time. The new time is set."
    assert others_body == "You are OK with the new time. The new time is set."


async def test_post_change_move_now_posts_class_only(database: db.Db) -> None:
    teacher, parent, noah, leo, offering_id, session_id = await _world(database)
    change_id = await _change(database, teacher, parent, noah, leo, session_id)
    await database.query("UPDATE move_changes SET state = 'applied', applied_by = 'move_now' WHERE id = $1", [change_id])
    out = await post_change(database, change_id)
    series_id = await offering_thread(database, teacher["providerId"], offering_id)
    assert out["chats"] == [series_id]
    series_bodies = [b for _, b in await _bodies(database, series_id)]
    assert series_bodies[0].startswith("You moved Movers from ") and series_bodies[1].startswith("Alex moved Movers from ")


async def test_post_change_class_row_prefixes_update(database: db.Db) -> None:
    teacher, parent, noah, leo, offering_id, session_id = await _world(database)
    change_id = await _change(database, teacher, parent, noah, leo, session_id)
    await post_change(database, change_id)
    rows = await list_threads(database, teacher)
    [series] = [t for t in rows if t["offeringId"] == offering_id]
    assert series["lastMessage"] is not None and series["lastMessage"].startswith("Update: You asked to move Movers from ")
    [mine] = [t for t in await list_threads(database, parent) if t["offeringId"] == offering_id]
    assert mine["lastMessage"] is not None and mine["lastMessage"].startswith("Update: Alex asked to move Movers from ")


async def test_post_change_camp_day_posts_event_line(database: db.Db) -> None:
    teacher = await world.coach("Alex Camp")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Camp")
    await world.registered(parent, await world.camp(teacher))
    [day] = await database.query(
        "SELECT d.id, d.event_id AS event, d.starts_at, d.ends_at FROM event_days d JOIN events e ON e.id = d.event_id"
        " WHERE e.creator_provider_id = $1 ORDER BY d.date LIMIT 1",
        [teacher["providerId"]],
    )
    [mine] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    await database.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, answer_by)"
        " VALUES ('chg_camp', 'class', 'coach', $1, $2, now() + interval '1 day')",
        [teacher["userId"], teacher["providerId"]],
    )
    await database.query(
        "INSERT INTO move_dates (id, change_id, day_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at)"
        " VALUES ('mdt_c', 'chg_camp', $1, '{time}', $2, $3, $2 + interval '2 hours', $3 + interval '2 hours')",
        [day["id"], day["starts_at"], day["ends_at"]],
    )
    await database.query("INSERT INTO move_answers (change_id, player_id, family_user_id) VALUES ('chg_camp', $1, $2)", [mine["id"], parent["userId"]])
    out = await post_change(database, "chg_camp")
    event_id = await event_thread(database, day["event"])
    assert event_id in out["chats"]
    event_bodies = [b for _, b in await _bodies(database, event_id)]
    assert event_bodies[0].startswith("You asked to move Summer Camp from ") and event_bodies[1].startswith("Alex asked to move Summer Camp from ")


async def test_post_change_card_attached_on_read(database: db.Db) -> None:
    teacher, parent, noah, leo, _offering_id, session_id = await _world(database)
    change_id = await _change(database, teacher, parent, noah, leo, session_id)
    out = await post_change(database, change_id)
    seen = await list_messages(database, parent, out["chats"][0], PageRequest(20, "", None))
    [first] = [m for m in seen["messages"] if m["update"] is not None and m["update"]["kind"] == "change_request"]
    assert first["update"] is not None and first["update"]["change"] is not None
    assert first["update"]["change"]["changeId"] == change_id


async def test_post_change_accept_final_names_time_and_booking(database: db.Db) -> None:
    teacher, parent, noah, leo, _offering_id, session_id = await _world(database)
    change_id = await _change(database, teacher, parent, noah, leo, session_id)
    await post_change(database, change_id)
    await database.query("UPDATE move_answers SET answer = 'yes', answered_at = now() WHERE change_id = $1", [change_id])
    await database.query("UPDATE move_changes SET state = 'applied', applied_by = 'move_now' WHERE id = $1", [change_id])
    out = await post_change(database, change_id)
    assert len(out["chats"]) == 1
    bodies = await _bodies(database, out["chats"][0])
    assert bodies[2][1].startswith("Dave accepted the new time for Movers: ")
    assert bodies[3][1].startswith("You accepted the new time for Movers: ")
    [booking] = await database.query(
        "SELECT id FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2 ORDER BY created_at DESC LIMIT 1", [session_id, parent["userId"]]
    )
    seen = await list_messages(database, parent, out["chats"][0], PageRequest(20, "", None))
    [line] = [m for m in seen["messages"] if m["update"] and m["update"]["kind"] == "change_answer"]
    assert line["update"]["action"] == {"label": "View booking", "path": f"/b/{booking['id']}"}
    coach_seen = await list_messages(database, teacher, out["chats"][0], PageRequest(20, "", None))
    [coach_line] = [m for m in coach_seen["messages"] if m["update"] and m["update"]["kind"] == "change_answer"]
    assert coach_line["update"]["action"] == {"label": "View booking", "path": f"/sessions/{session_id}"}


async def test_post_change_decline_names_time(database: db.Db) -> None:
    teacher, parent, noah, leo, _offering_id, session_id = await _world(database)
    change_id = await _change(database, teacher, parent, noah, leo, session_id, "one_on_one", "player")
    await post_change(database, change_id)
    await database.query("UPDATE move_answers SET answer = 'no', answered_at = now() WHERE change_id = $1", [change_id])
    out = await post_change(database, change_id)
    bodies = await _bodies(database, out["chats"][0])
    assert bodies[2][1].startswith("Dave declined the new time for Leo and Noah’s private lesson: ")
    assert bodies[3][1].startswith("You declined the new time for Leo and Noah’s private lesson: ")


async def test_post_change_place_only_names_place(database: db.Db) -> None:
    teacher, parent, noah, leo, _offering_id, session_id = await _world(database)
    change_id = await _change(database, teacher, parent, noah, leo, session_id, "one_on_one", "player")
    await database.query(
        "UPDATE move_dates SET new_starts_at = old_starts_at, new_ends_at = old_ends_at, new_place = 'Court 4' WHERE change_id = $1", [change_id]
    )
    await post_change(database, change_id)
    await database.query("UPDATE move_answers SET answer = 'yes', answered_at = now() WHERE change_id = $1", [change_id])
    out = await post_change(database, change_id)
    bodies = await _bodies(database, out["chats"][0])
    assert "accepted the new place for Leo and Noah’s private lesson: Court 4" in bodies[2][1]


async def test_post_change_ask_carries_reason_in_detail(database: db.Db) -> None:
    teacher, parent, noah, leo, _offering_id, session_id = await _world(database)
    change_id = await _change(database, teacher, parent, noah, leo, session_id)
    await database.query("UPDATE move_changes SET reason_key = 'work_school', note = 'Math olympiad that day.' WHERE id = $1", [change_id])
    async with tx() as t:
        out = await post_change(t, change_id)
    assert out["chats"]
    [row] = await database.query(
        "SELECT update_detail FROM messages WHERE conversation_id = $1 AND update_kind = 'change_request' ORDER BY created_at LIMIT 1", [out["chats"][0]]
    )
    assert row["update_detail"] == "Work or school · Math olympiad that day."


async def _two_family_change(database: db.Db) -> tuple:
    from app.domains.chat.service.threads import direct_thread, offering_thread

    teacher = await world.coach("Alex Scope")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    first = await world.player("Dave Scope")
    noah = await world.junior(first, "Noah Scope", 2015)
    second = await world.player("Pam Scope")
    ann = await world.junior(second, "Ann Scope", 2016)
    leo = await world.junior(second, "Leo Scope", 2017)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], ann["id"], leo["id"]]])
    lesson = await world.lesson(teacher, title="Scoped", audience="juniors", capacity=8)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    await world.booked(first, session["id"], playerIds=[noah["id"]], method="cash")
    await world.booked(second, session["id"], playerIds=[ann["id"], leo["id"]], method="cash")
    [row] = await database.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, answer_by)"
        " VALUES ($1, 'class', 'coach', $2, $3, now() + interval '1 day') RETURNING id",
        ["chg_scope1", teacher["userId"], teacher["providerId"]],
    )
    await database.query(
        "INSERT INTO move_dates (id, change_id, session_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at)"
        " VALUES ('mdt_scope1', $1, $2, '{time}', date_trunc('day', now()) + interval '2 days 14 hours', date_trunc('day', now()) + interval '2 days 15 hours',"
        " date_trunc('day', now()) + interval '2 days 16 hours', date_trunc('day', now()) + interval '2 days 17 hours')",
        [row["id"], session["id"]],
    )
    await database.query(
        "INSERT INTO move_answers (change_id, player_id, family_user_id) VALUES ($1, $2, $4), ($1, $3, $5), ($1, $6, $5)",
        [row["id"], noah["id"], ann["id"], first["userId"], second["userId"], leo["id"]],
    )
    async with tx() as t:
        await post_change(t, row["id"])
    lib = await direct_thread(database, teacher["providerId"], first["userId"])
    pam = await direct_thread(database, teacher["providerId"], second["userId"])
    klass = await offering_thread(database, teacher["providerId"], lesson["offering"]["id"])
    return teacher, first, second, row["id"], lib, pam, klass


async def _change_card(database: db.Db, viewer: dict, thread_id: str) -> dict:
    seen = await list_messages(database, viewer, thread_id, PageRequest(20, "", None))
    [line] = [m for m in seen["messages"] if (m["update"] or {}).get("change") is not None]
    assert line["update"] is not None
    return line["update"]["change"]


async def test_move_card_scopes_to_private_thread_family(database: db.Db) -> None:
    teacher, first, second, _change_id, lib, pam, klass = await _two_family_change(database)
    coach_private = await _change_card(database, teacher, lib)
    assert [p["playerId"] for p in coach_private["players"]] == [
        (await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [first["userId"]]))[0]["id"]
    ] or [p["name"] for p in coach_private["players"]] == ["Noah Scope"]
    assert coach_private["counts"]["total"] == 1
    coach_class = await _change_card(database, teacher, klass)
    assert coach_class["counts"]["total"] == 3
    assert len(coach_class["players"]) == 3
    family_card = await _change_card(database, first, lib)
    assert [p["name"] for p in family_card["players"]] == ["Noah Scope"]
    two_kid = await _change_card(database, second, pam)
    assert sorted(p["name"] for p in two_kid["players"]) == ["Ann Scope", "Leo Scope"]
    assert two_kid["counts"]["total"] == 3
    coach_pam = await _change_card(database, teacher, pam)
    assert sorted(p["name"] for p in coach_pam["players"]) == ["Ann Scope", "Leo Scope"]
    assert coach_pam["counts"]["total"] == 2


async def _private_change(database: db.Db, teacher: dict, parent: dict, kid: dict, session_id: str, answer: str, state: str, by: str) -> str:
    [row] = await database.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, answer_by, state, applied_by, end_reason)"
        " VALUES ($1, 'one_on_one', 'coach', $2, $3, now() + interval '1 day', $4, $5, $6) RETURNING id",
        ["chg_last1", teacher["userId"], teacher["providerId"], state, by if state == "applied" else None, by if state == "ended" else None],
    )
    await database.query(
        "INSERT INTO move_dates (id, change_id, session_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at)"
        " VALUES ('mdt_last1', $1, $2, '{time}', date_trunc('day', now()) + interval '2 days 14 hours', date_trunc('day', now()) + interval '2 days 15 hours',"
        " date_trunc('day', now()) + interval '2 days 16 hours', date_trunc('day', now()) + interval '2 days 17 hours')",
        [row["id"], session_id],
    )
    await database.query(
        "INSERT INTO move_answers (change_id, player_id, family_user_id, answer, answered_at) VALUES ($1, $2, $3, $4, now())",
        [row["id"], kid["id"], parent["userId"], answer],
    )
    return row["id"]


async def _last_line(database: db.Db, thread_id: str) -> str:
    [row] = await database.query("SELECT body FROM messages WHERE conversation_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1", [thread_id])
    return row["body"]


async def test_settling_yes_posts_the_line(database: db.Db) -> None:
    teacher, parent, _noah, leo, _offering, session_id = await _world(database)
    out = await post_change(database, await _private_change(database, teacher, parent, leo, session_id, "yes", "applied", "answers"))
    assert len(out["chats"]) == 1
    coach = [b for a, b in await _bodies(database, out["chats"][0]) if a == "coach"]
    family = [b for a, b in await _bodies(database, out["chats"][0]) if a == "others"]
    assert coach and "accepted the new time" in coach[0] and "Waiting" not in coach[0]
    assert family and "accepted the new time" in family[0]
    assert "accepted the new time" in await _last_line(database, out["chats"][0])


async def test_settling_no_posts_the_line(database: db.Db) -> None:
    teacher, parent, _noah, leo, _offering, session_id = await _world(database)
    out = await post_change(database, await _private_change(database, teacher, parent, leo, session_id, "no", "ended", "declined"))
    assert len(out["chats"]) == 1
    coach = [b for a, b in await _bodies(database, out["chats"][0]) if a == "coach"]
    family = [b for a, b in await _bodies(database, out["chats"][0]) if a == "others"]
    assert coach and "declined the new time" in coach[0] and "Waiting" not in coach[0]
    assert family and "declined the new time" in family[0]
    assert "declined the new time" in await _last_line(database, out["chats"][0])


async def test_last_of_six_posts_the_line(database: db.Db) -> None:
    teacher, parent, noah, leo, _offering, session_id = await _world(database)
    kids = [await world.junior(parent, name, 2016) for name in ("Amy Settled", "Ben Settled", "Cid Settled", "Dan Settled")]
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[k["id"] for k in kids]])
    await world.booked(parent, session_id, playerIds=[k["id"] for k in kids], method="cash")
    change_id = await _change(database, teacher, parent, noah, leo, session_id)
    await database.query(
        "INSERT INTO move_answers (change_id, player_id, family_user_id, answer, answered_at)"
        " SELECT $1, id, $2, 'yes', now() - (6 - s.rn) * interval '1 minute'"
        " FROM (SELECT id, row_number() OVER () AS rn FROM players WHERE id = ANY($3)) s",
        [change_id, parent["userId"], [k["id"] for k in kids]],
    )
    await database.query(
        "UPDATE move_answers SET answer = 'yes', answered_at = now() - interval '10 minutes' WHERE change_id = $1 AND player_id = ANY($2)",
        [change_id, [noah["id"], leo["id"]]],
    )
    await database.query("UPDATE move_changes SET state = 'applied', applied_by = 'answers' WHERE id = $1", [change_id])
    out = await post_change(database, change_id)
    assert len(out["chats"]) == 1
    assert "accepted the new time" in await _last_line(database, out["chats"][0])


async def _cant_change(database: db.Db, new_start: str) -> tuple:
    teacher, parent, noah, leo, _offering_id, session_id = await _world(database)
    change_id = await _change(database, teacher, parent, noah, leo, session_id)
    await database.query("UPDATE move_changes SET state = 'applied', applied_by = 'move_now' WHERE id = $1", [change_id])
    await database.query("UPDATE move_dates SET new_starts_at = $1::timestamptz WHERE change_id = $2", [new_start, change_id])
    return teacher, parent, noah, leo, change_id


async def test_cant_one_child_cancels_spot_line(database: db.Db) -> None:
    _teacher, _parent, noah, _leo, change_id = await _cant_change(database, "2026-12-09T02:00:00Z")
    await database.query("UPDATE move_answers SET answer = 'cant', answered_at = now() WHERE change_id = $1 AND player_id = $2", [change_id, noah["id"]])
    out = await post_change(database, change_id)
    assert len(out["chats"]) == 1
    [(coach_aud, coach_body), (others_aud, others_body)] = await _bodies(database, out["chats"][0])
    assert (coach_aud, others_aud) == ("coach", "others")
    assert coach_body == "Dave cancelled Noah’s spot in Movers on Tue, Dec 8 at 6 PM."
    assert others_body == "You cancelled Noah’s spot in Movers on Tue, Dec 8 at 6 PM."


async def test_cant_two_children_cancel_spots_line(database: db.Db) -> None:
    _teacher, _parent, _noah, _leo, change_id = await _cant_change(database, "2026-12-09T02:00:00Z")
    await database.query("UPDATE move_answers SET answer = 'cant', answered_at = now() WHERE change_id = $1", [change_id])
    out = await post_change(database, change_id)
    [(coach_aud, coach_body), (others_aud, others_body)] = await _bodies(database, out["chats"][0])
    assert (coach_aud, others_aud) == ("coach", "others")
    assert coach_body == "Dave cancelled Leo and Noah’s spots in Movers on Tue, Dec 8 at 6 PM."
    assert others_body == "You cancelled Leo and Noah’s spots in Movers on Tue, Dec 8 at 6 PM."


async def test_cant_adult_cancels_a_spot_line(database: db.Db) -> None:
    teacher, parent, _noah, _leo, change_id = await _cant_change(database, "2026-12-09T02:00:00Z")
    [grace] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    await database.query(
        "INSERT INTO move_answers (change_id, player_id, family_user_id, answer, answered_at) VALUES ($1, $2, $3, 'cant', now())",
        [change_id, grace["id"], parent["userId"]],
    )
    assert teacher["userId"] is not None
    out = await post_change(database, change_id)
    [(coach_aud, coach_body), (others_aud, others_body)] = await _bodies(database, out["chats"][0])
    assert (coach_aud, others_aud) == ("coach", "others")
    assert coach_body == "Dave cancelled a spot in Movers on Tue, Dec 8 at 6 PM."
    assert others_body == "You cancelled a spot in Movers on Tue, Dec 8 at 6 PM."


async def test_cant_place_move_names_day_and_time(database: db.Db) -> None:
    _teacher, _parent, noah, _leo, change_id = await _cant_change(database, "2026-12-09T02:00:00Z")
    await database.query(
        "UPDATE move_dates SET changes = '{place}', old_starts_at = '2026-12-09T00:00:00Z', new_starts_at = '2026-12-09T00:00:00Z',"
        " old_place = 'East Courts', new_place = 'West Courts' WHERE change_id = $1",
        [change_id],
    )
    await database.query("UPDATE move_answers SET answer = 'cant', answered_at = now() WHERE change_id = $1 AND player_id = $2", [change_id, noah["id"]])
    out = await post_change(database, change_id)
    [(coach_aud, coach_body), (others_aud, others_body)] = await _bodies(database, out["chats"][0])
    assert (coach_aud, others_aud) == ("coach", "others")
    assert coach_body == "Dave cancelled Noah’s spot in Movers on Tue, Dec 8 at 4 PM."
    assert others_body == "You cancelled Noah’s spot in Movers on Tue, Dec 8 at 4 PM."


async def test_yes_no_lines_unchanged(database: db.Db) -> None:
    _teacher, _parent, noah, _leo, change_id = await _cant_change(database, "2026-12-09T02:00:00Z")
    await database.query("UPDATE move_answers SET answer = 'yes', answered_at = now() WHERE change_id = $1 AND player_id = $2", [change_id, noah["id"]])
    out = await post_change(database, change_id)
    [(coach_aud, coach_body), (others_aud, others_body)] = await _bodies(database, out["chats"][0])
    assert (coach_aud, others_aud) == ("coach", "others")
    assert coach_body.startswith("Dave accepted the new time for Movers: ") and coach_body.endswith(".") and "Waiting" not in coach_body
    assert others_body.startswith("You accepted the new time for Movers: ") and others_body.endswith(".") and "Waiting" not in others_body


async def _camp_world(database: db.Db) -> tuple:
    teacher = await world.coach("Alex Camp")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Camp")
    noah = await world.junior(parent, "Noah Camp", 2015)
    leo = await world.junior(parent, "Leo Camp", 2017)
    made = await world.camp(teacher, title="Winter Junior Camp")
    event_id = made["event"]["id"]
    days = await database.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    return teacher, parent, noah, leo, event_id, [d["id"] for d in days]


async def _camp_change(database: db.Db, teacher: dict, parent: dict, noah: dict, leo: dict, day_id: str, new_start: str) -> str:
    [row] = await database.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, answer_by, state, applied_by)"
        " VALUES ('chg_camp1', 'class', 'coach', $1, $2, now() + interval '1 day', 'applied', 'move_now') RETURNING id",
        [teacher["userId"], teacher["providerId"]],
    )
    await database.query(
        "INSERT INTO move_dates (id, change_id, day_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at)"
        " VALUES ('mdc_1', $1, $2, '{time}', '2026-12-22T17:00:00Z', '2026-12-22T20:00:00Z', $3::timestamptz, '2026-12-22T21:00:00Z')",
        [row["id"], day_id, new_start],
    )
    await database.query(
        "INSERT INTO move_answers (change_id, player_id, family_user_id) VALUES ($1, $2, $4), ($1, $3, $4)",
        [row["id"], noah["id"], leo["id"], parent["userId"]],
    )
    return row["id"]


async def test_cant_camp_day_one_child(database: db.Db) -> None:
    _teacher, _parent, noah, _leo, event_id, days = await _camp_world(database)
    teacher, parent = _teacher, _parent
    await database.query("UPDATE event_days SET starts_at = '2026-12-22T17:00:00Z' WHERE id = $1", [days[0]])
    change_id = await _camp_change(database, teacher, parent, noah, _leo, days[0], "2026-12-22T17:00:00Z")
    await database.query("UPDATE move_answers SET answer = 'cant', answered_at = now() WHERE change_id = $1 AND player_id = $2", [change_id, noah["id"]])
    assert event_id is not None
    out = await post_change(database, change_id)
    assert len(out["chats"]) == 1
    [(coach_aud, coach_body), (others_aud, others_body)] = await _bodies(database, out["chats"][0])
    assert (coach_aud, others_aud) == ("coach", "others")
    assert coach_body == "Dave cancelled Noah’s spot in Winter Junior Camp on Tue, Dec 22."
    assert others_body == "You cancelled Noah’s spot in Winter Junior Camp on Tue, Dec 22."


async def test_cant_camp_day_two_children(database: db.Db) -> None:
    _teacher, _parent, noah, leo, event_id, days = await _camp_world(database)
    teacher, parent = _teacher, _parent
    await database.query("UPDATE event_days SET starts_at = '2026-12-22T17:00:00Z' WHERE id = $1", [days[0]])
    change_id = await _camp_change(database, teacher, parent, noah, leo, days[0], "2026-12-22T17:00:00Z")
    await database.query("UPDATE move_answers SET answer = 'cant', answered_at = now() WHERE change_id = $1", [change_id])
    assert event_id is not None
    out = await post_change(database, change_id)
    [(coach_aud, coach_body), (others_aud, others_body)] = await _bodies(database, out["chats"][0])
    assert (coach_aud, others_aud) == ("coach", "others")
    assert coach_body == "Dave cancelled Noah and Leo’s spot in Winter Junior Camp on Tue, Dec 22."
    assert others_body == "You cancelled Noah and Leo’s spot in Winter Junior Camp on Tue, Dec 22."


async def test_cant_camp_day_two_sessions_names_time(database: db.Db) -> None:
    _teacher, _parent, noah, _leo, event_id, days = await _camp_world(database)
    teacher, parent = _teacher, _parent
    await database.query("UPDATE event_days SET starts_at = '2026-12-22T17:00:00Z' WHERE id = $1", [days[0]])
    await database.query("UPDATE event_days SET starts_at = '2026-12-22T23:00:00Z' WHERE id = $1", [days[1]])
    change_id = await _camp_change(database, teacher, parent, noah, _leo, days[1], "2026-12-22T23:00:00Z")
    await database.query("UPDATE move_answers SET answer = 'cant', answered_at = now() WHERE change_id = $1 AND player_id = $2", [change_id, noah["id"]])
    assert event_id is not None
    out = await post_change(database, change_id)
    [(coach_aud, coach_body), (others_aud, others_body)] = await _bodies(database, out["chats"][0])
    assert (coach_aud, others_aud) == ("coach", "others")
    assert coach_body == "Dave cancelled Noah’s spot in Winter Junior Camp on Tue, Dec 22 at 3 PM."
    assert others_body == "You cancelled Noah’s spot in Winter Junior Camp on Tue, Dec 22 at 3 PM."
