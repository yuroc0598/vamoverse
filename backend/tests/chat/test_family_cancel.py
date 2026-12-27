from app.core import db
from app.domains.chat.service.family_cancel import post_camp_cancelled, post_family_cancelled
from tests import world


async def _world(database: db.Db, kind: str = "group") -> tuple:
    teacher = await world.coach("Alex Cancel")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Cancel")
    noah = await world.junior(parent, "Noah Cancel", 2015)
    leo = await world.junior(parent, "Leo Cancel", 2017)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    lesson = await world.lesson(teacher, title="Cancels", kind=kind, audience="juniors", capacity=6)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    return teacher, parent, noah, leo, session["id"]


async def _booked_id(database: db.Db, parent: dict, session_id: str, player_id: str) -> str:
    await world.booked(parent, session_id, playerIds=[player_id], method="cash")
    [row] = await database.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, player_id])
    return row["id"]


async def _bodies(database: db.Db, thread_id: str) -> list[tuple]:
    rows = await database.query(
        "SELECT audience, body FROM messages WHERE conversation_id = $1 AND update_kind IS DISTINCT FROM 'booking_confirmed'"
        " AND update_kind IS DISTINCT FROM 'camp_signed_up' ORDER BY created_at, audience",
        [thread_id],
    )
    return [(r["audience"], r["body"]) for r in rows]


async def test_family_cancel_posts_both_lines(database: db.Db) -> None:
    _teacher, parent, noah, _leo, session_id = await _world(database)
    booking_id = await _booked_id(database, parent, session_id, noah["id"])
    out = await post_family_cancelled(database, [booking_id], {"key": "sick", "label": "Sick", "note": "Back next Tuesday."})
    assert len(out["chats"]) == 1
    [(coach_aud, coach_body), (others_aud, others_body)] = await _bodies(database, out["chats"][0])
    assert (coach_aud, others_aud) == ("coach", "others")
    assert coach_body.startswith("Dave cancelled Noah’s spot in Cancels on ") and coach_body.endswith(".") and "\n" not in coach_body
    assert others_body.startswith("You cancelled Noah’s spot in Cancels on ") and others_body.endswith(".")
    [detail] = await database.query(
        "SELECT update_detail FROM messages WHERE conversation_id = $1 AND update_kind = 'booking_cancelled_family' LIMIT 1", [out["chats"][0]]
    )
    assert detail["update_detail"] == "Sick · Back next Tuesday."


async def test_family_cancel_private_lesson(database: db.Db) -> None:
    teacher = await world.coach("Alex Priv")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Priv")
    lesson = await world.lesson(teacher, title="Priv", kind="private", audience="adults", capacity=1)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    await world.booked(parent, session["id"])
    [mine] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    [booking] = await database.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], mine["id"]])
    out = await post_family_cancelled(database, [booking["id"]])
    bodies = await _bodies(database, out["chats"][0])
    [(_coach_aud, coach_body), (_others_aud, others_body)] = bodies[-2:]
    assert "the private lesson" in coach_body and "\n" not in coach_body
    assert "your private lesson" in others_body


async def test_family_cancel_two_kids_one_spot(database: db.Db) -> None:
    _teacher, parent, noah, leo, session_id = await _world(database)
    first = await _booked_id(database, parent, session_id, noah["id"])
    second = await _booked_id(database, parent, session_id, leo["id"])
    out = await post_family_cancelled(database, [first, second])
    assert len(out["chats"]) == 1
    [(_coach_aud, coach_body), (_others_aud, others_body)] = await _bodies(database, out["chats"][0])
    assert "Noah and Leo’s spot in Cancels on " in coach_body
    assert "Noah and Leo’s spot in Cancels on " in others_body


async def test_family_cancel_series_lists_days(database: db.Db) -> None:
    teacher = await world.coach("Alex Series")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Series")
    noah = await world.junior(parent, "Noah Series", 2015)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    lesson = await world.lesson(teacher, title="Series", kind="group", audience="juniors", capacity=6, repeat_weekdays=[2], end_date=world.in_days(30))
    sessions = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 3", [lesson["offering"]["id"]])
    ids = [await _booked_id(database, parent, s["id"], noah["id"]) for s in sessions]
    out = await post_family_cancelled(database, ids)
    [(_coach_aud, coach_body), (_others_aud, _others_body)] = await _bodies(database, out["chats"][0])
    assert coach_body.startswith("Dave cancelled Noah’s spot in Series on ") and coach_body.count(", ") >= 1 and " and " in coach_body


async def test_family_cancel_replay_posts_nothing(database: db.Db) -> None:
    _teacher, parent, noah, _leo, session_id = await _world(database)
    booking_id = await _booked_id(database, parent, session_id, noah["id"])
    first = await post_family_cancelled(database, [booking_id])
    assert await post_family_cancelled(database, [booking_id]) == {"chats": [first["chats"][0]]}
    assert len(await _bodies(database, first["chats"][0])) == 2


async def test_family_cancel_skips_blocked(database: db.Db) -> None:
    teacher, parent, noah, _leo, session_id = await _world(database)
    booking_id = await _booked_id(database, parent, session_id, noah["id"])
    await database.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], parent["userId"]])
    out = await post_family_cancelled(database, [booking_id])
    assert await _bodies(database, out["chats"][0]) == []


async def test_camp_cancel_posts_day_line(database: db.Db) -> None:
    teacher = await world.coach("Alex Camp")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Camp")
    noah = await world.junior(parent, "Noah Camp", 2015)
    camp = await world.camp(teacher, title="Winter Junior Camp", audience="juniors")
    [day] = await database.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1", [camp["event"]["id"]])
    await world.registered(parent, camp, playerId=noah["id"])
    [reg] = await database.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [camp["event"]["id"], noah["id"]])
    out = await post_camp_cancelled(database, day["id"], [reg["id"]], {"key": "sick", "label": "Sick", "note": None})
    assert len(out["chats"]) == 1
    [(_coach_aud, coach_body), (_others_aud, others_body)] = await _bodies(database, out["chats"][0])
    assert coach_body.startswith("Dave cancelled Noah’s spot in Winter Junior Camp on ") and coach_body.endswith(".") and "\n" not in coach_body
    assert others_body.startswith("You cancelled Noah’s spot in Winter Junior Camp on ")


async def test_camp_cancel_whole_signup_names_days(database: db.Db) -> None:
    teacher = await world.coach("Alex Whole")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Whole")
    noah = await world.junior(parent, "Noah Whole", 2015)
    leo = await world.junior(parent, "Leo Whole", 2017)
    camp = await world.camp(teacher, title="Winter Junior Camp", audience="juniors")
    await world.registered(parent, camp, playerId=noah["id"])
    await world.registered(parent, camp, playerId=leo["id"])
    regs = await database.query("SELECT id FROM event_registrations WHERE event_id = $1 ORDER BY player_name", [camp["event"]["id"]])
    out = await post_camp_cancelled(database, None, [r["id"] for r in regs])
    assert len(out["chats"]) == 1
    [(_coach_aud, coach_body), (_others_aud, others_body)] = await _bodies(database, out["chats"][0])
    assert coach_body == f"Dave cancelled Noah and Leo’s spot in Winter Junior Camp on {coach_body.split(' on ', 1)[1]}"
    assert others_body.startswith("You cancelled Noah and Leo’s spot in Winter Junior Camp on ")
    assert "Late fee" not in coach_body and "Late fee" not in others_body


async def test_coach_cancel_posts_reason_in_detail(database: db.Db) -> None:
    from app.domains.bookings.service.booking_updates import post_booking_cancelled_update
    from app.domains.chat.service.threads import direct_thread

    teacher = await world.coach("Alex Coach")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Coach")
    lesson = await world.lesson(teacher, title="Priv", kind="private", audience="adults", capacity=1)
    [session] = await database.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    await world.booked(parent, session["id"])
    [mine] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    [booking] = await database.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], mine["id"]])
    thread_id = await direct_thread(database, teacher["providerId"], parent["userId"])
    await database.query("UPDATE bookings SET cancel_reason_key = 'weather', cancel_note = 'Court flooded, see you Wednesday.' WHERE id = $1", [booking["id"]])
    assert await post_booking_cancelled_update(
        database,
        {"id": booking["id"], "playerId": mine["id"]},
        {
            "kind": "private",
            "title": "Priv",
            "providerId": teacher["providerId"],
            "providerName": "Alex Rivera",
            "startsAt": session["starts_at"],
            "timezone": "America/Los_Angeles",
        },
    )
    [row] = await database.query(
        "SELECT body, update_detail FROM messages WHERE conversation_id = $1 AND update_kind = 'booking_cancelled' ORDER BY created_at LIMIT 1", [thread_id]
    )
    assert "cancelled" in row["body"] and "\n" not in row["body"]
    assert row["update_detail"] == "Weather · Court flooded, see you Wednesday."


async def test_family_cancel_note_never_reaches_another_family(database: db.Db) -> None:
    from app.core.paging import PageRequest
    from app.domains.bookings.schemas import Cancellation
    from app.domains.bookings.service.cancel_request import cancel
    from app.domains.chat.service.inbox import list_threads
    from app.domains.chat.service.reading import list_messages
    from app.domains.chat.service.threads import direct_thread, offering_thread

    teacher = await world.coach("Alex Note")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    first = await world.player("Dave Note")
    noah = await world.junior(first, "Noah Note", 2015)
    second = await world.player("Pam Note")
    ann = await world.junior(second, "Ann Note", 2016)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], ann["id"]]])
    lesson = await world.lesson(teacher, title="Noted", kind="group", audience="juniors", capacity=6)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    await world.booked(first, session["id"], playerIds=[noah["id"]], method="cash")
    await world.booked(second, session["id"], playerIds=[ann["id"]], method="cash")
    class_id = await offering_thread(database, teacher["providerId"], lesson["offering"]["id"])
    own_id = await direct_thread(database, teacher["providerId"], first["userId"])
    other_id = await direct_thread(database, teacher["providerId"], second["userId"])
    [booking] = await database.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], noah["id"]])
    await cancel(database, first, booking["id"], Cancellation(reason_key="sick", note="Noah threw up twice"), None)
    seen_own = await list_messages(database, first, own_id, PageRequest(20, "", None))
    assert any((m["update"] or {}).get("detail") == "Sick · Noah threw up twice" for m in seen_own["messages"])
    seen_other = await list_messages(database, second, other_id, PageRequest(20, "", None))
    seen_class = await list_messages(database, second, class_id, PageRequest(20, "", None))
    for message in [*seen_other["messages"], *seen_class["messages"]]:
        assert "threw up" not in (message["body"] or "")
        assert "threw up" not in ((message["update"] or {}).get("detail") or "")
    for thread in await list_threads(database, second, None, None):
        assert "threw up" not in (thread.get("lastMessage") or "")
    rows = await database.query("SELECT title, body FROM notifications WHERE user_id = $1", [second["userId"]])
    assert rows == [] or all("threw up" not in (r["title"] or "") and "threw up" not in (r["body"] or "") for r in rows)
    coach_rows = await database.query("SELECT body FROM notifications WHERE user_id = $1", [teacher["userId"]])
    assert any("threw up twice" in (r["body"] or "") for r in coach_rows)
