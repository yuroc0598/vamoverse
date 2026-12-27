from app.core import db
from app.domains.chat.service.system import post_system_message
from tests import world


async def _booked_id(database: db.Db, parent: dict, session_id: str, player_id: str) -> str:
    await world.booked(parent, session_id, playerIds=[player_id], method="cash")
    [row] = await database.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, player_id])
    return row["id"]


async def _ids(database: db.Db, teacher: dict, parent: dict) -> list:
    return [teacher["providerId"], parent["userId"]]


async def _no_thread(database: db.Db, teacher: dict, parent: dict) -> None:
    await database.query("DELETE FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'", await _ids(database, teacher, parent))


async def _bodies(database: db.Db, teacher: dict, parent: dict) -> list[tuple]:
    ids = await _ids(database, teacher, parent)
    [thread] = await database.query("SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'", ids)
    rows = await database.query("SELECT audience, body, update_kind FROM messages WHERE conversation_id = $1 ORDER BY created_at, audience", [thread["id"]])
    return [(r["audience"], r["body"], r["update_kind"]) for r in rows]


async def test_booked_hitting_posts_reader_lines(database: db.Db) -> None:
    teacher = await world.coach("Sam Book")
    await database.query("UPDATE providers SET safety_status = 'verified', offers_hitting = true WHERE id = $1", [teacher["providerId"]])
    maya = await world.player("Maya Book")
    lesson = await world.lesson(teacher, title="Hitting", kind="hitting", audience="adults", capacity=1)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    [mine] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    booking_id = await _booked_id(database, maya, session["id"], mine["id"])
    await _no_thread(database, teacher, maya)
    await post_system_message(database, {"kind": "booked", "bookingIds": [booking_id]})
    [(coach_aud, coach_body, coach_kind), (others_aud, others_body, others_kind)] = await _bodies(database, teacher, maya)
    assert (coach_aud, others_aud) == ("coach", "others")
    assert (coach_kind, others_kind) == ("booking_confirmed", "booking_confirmed")
    assert coach_body.startswith("Maya booked paid hitting for ") and coach_body.endswith(".")
    assert others_body.startswith("You booked paid hitting with Sam for ") and others_body.endswith(".")


async def test_booked_private_child_posts_lesson_line(database: db.Db) -> None:
    teacher = await world.coach("Alex Book")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Book")
    noah = await world.junior(parent, "Noah Book", 2015)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    lesson = await world.lesson(teacher, title="Privates", kind="private", audience="juniors", capacity=1)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    booking_id = await _booked_id(database, parent, session["id"], noah["id"])
    await _no_thread(database, teacher, parent)
    await post_system_message(database, {"kind": "booked", "bookingIds": [booking_id]})
    [(_a1, coach_body, _k1), (_a2, others_body, _k2)] = await _bodies(database, teacher, parent)
    assert coach_body.startswith("Dave booked Noah’s private lesson for ")
    assert others_body.startswith("You booked Noah’s private lesson with Alex for ")


async def test_booked_group_child_posts_spot_line(database: db.Db) -> None:
    teacher = await world.coach("Alex Book")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Book")
    noah = await world.junior(parent, "Noah Book", 2015)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    lesson = await world.lesson(teacher, title="Junior Development (10–14)", kind="group", audience="juniors", capacity=8)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    booking_id = await _booked_id(database, parent, session["id"], noah["id"])
    await _no_thread(database, teacher, parent)
    await post_system_message(database, {"kind": "booked", "bookingIds": [booking_id]})
    [(_a1, coach_body, _k1), (_a2, others_body, _k2)] = await _bodies(database, teacher, parent)
    assert coach_body.startswith("Noah’s spot in Junior Development is booked for ")
    assert others_body.startswith("Noah’s spot in Junior Development with Alex is booked for ")


async def test_booked_group_self_posts_a_spot_line(database: db.Db) -> None:
    teacher = await world.coach("Alex Self")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    maya = await world.player("Maya Self")
    lesson = await world.lesson(teacher, title="3.5 Doubles Clinic", kind="group", audience="adults", capacity=8)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    [mine] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    booking_id = await _booked_id(database, maya, session["id"], mine["id"])
    await _no_thread(database, teacher, maya)
    await post_system_message(database, {"kind": "booked", "bookingIds": [booking_id]})
    [(_a1, coach_body, _k1), (_a2, others_body, _k2)] = await _bodies(database, teacher, maya)
    assert coach_body.startswith("Maya’s spot in 3.5 Doubles Clinic is booked for ")
    assert others_body.startswith("Your spot in 3.5 Doubles Clinic with Alex is booked for ")


async def test_booked_two_dates_posts_one_line(database: db.Db) -> None:
    teacher = await world.coach("Alex Two")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Two")
    noah = await world.junior(parent, "Noah Two", 2015)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    lesson = await world.lesson(
        teacher, title="Twice", kind="group", audience="juniors", capacity=8, startTime="18:00", repeat_weekdays=[2], end_date=world.in_days(30)
    )
    sessions = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 2", [lesson["offering"]["id"]])
    first_id = await _booked_id(database, parent, sessions[0]["id"], noah["id"])
    second_id = await _booked_id(database, parent, sessions[1]["id"], noah["id"])
    await _no_thread(database, teacher, parent)
    await post_system_message(database, {"kind": "booked", "bookingIds": [first_id, second_id]})
    bodies = await _bodies(database, teacher, parent)
    assert len(bodies) == 2
    assert bodies[0][1].startswith("Noah’s spot in Twice is booked for ")


async def test_booked_between_coaches_posts_in_pair(database: db.Db) -> None:
    teacher = await world.coach("Alex Pair")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    student = await world.coach("Sam Pair")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [student["providerId"]])
    lesson = await world.lesson(teacher, title="Paired", kind="group", audience="adults", capacity=8)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    [mine] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [student["userId"]])
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [mine["id"]])
    booking_id = await _booked_id(database, student, session["id"], mine["id"])
    await _no_thread(database, teacher, student)
    await post_system_message(database, {"kind": "booked", "bookingIds": [booking_id]})
    low, high = sorted([teacher["userId"], student["userId"]])
    [pair] = await database.query("SELECT id FROM conversations WHERE kind = 'pair' AND pair_user_a = $1 AND pair_user_b = $2", [low, high])
    rows = await database.query("SELECT body FROM messages WHERE conversation_id = $1 ORDER BY created_at, audience", [pair["id"]])
    assert [r["body"] for r in rows] != []
    assert "Sam’s spot in Paired is booked for " in rows[0]["body"] or "Sam’s spot in Paired is booked for " in rows[-1]["body"]
    direct = await database.query(
        "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'", [teacher["providerId"], student["userId"]]
    )
    assert direct == []


async def test_booked_between_coaches_keeps_old_direct(database: db.Db) -> None:
    from app.domains.chat.service.sending import send_message
    from app.domains.chat.service.threads import direct_thread

    teacher = await world.coach("Alex Keep")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    student = await world.coach("Sam Keep")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [student["providerId"]])
    thread_id = await direct_thread(database, teacher["providerId"], student["userId"])
    await send_message(database, teacher, thread_id, "see you soon")
    lesson = await world.lesson(teacher, title="Kept", kind="group", audience="adults", capacity=8)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    [mine] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [student["userId"]])
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [mine["id"]])
    booking_id = await _booked_id(database, student, session["id"], mine["id"])
    await post_system_message(database, {"kind": "booked", "bookingIds": [booking_id]})
    again = await direct_thread(database, teacher["providerId"], student["userId"])
    assert again == thread_id
