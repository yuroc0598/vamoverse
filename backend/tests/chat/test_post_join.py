from app.core import db
from app.domains.chat.service.joins import post_join
from tests import world


async def _asked(database: db.Db) -> tuple:
    teacher = await world.coach("Alex Join")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Join")
    lesson = await world.lesson(teacher, title="Advanced Group", kind="group", audience="adults", capacity=8)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    [mine] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    await world.booked(parent, session["id"], playerIds=[mine["id"]], method="cash")
    [row] = await database.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], mine["id"]])
    await database.query("UPDATE bookings SET status = 'requested' WHERE id = $1", [row["id"]])
    return teacher, parent, row["id"]


async def _bodies(database: db.Db, thread_id: str) -> list[tuple]:
    rows = await database.query(
        "SELECT audience, body FROM messages WHERE conversation_id = $1 AND update_kind IS DISTINCT FROM 'booking_confirmed' ORDER BY created_at, audience",
        [thread_id],
    )
    return [(r["audience"], r["body"]) for r in rows]


async def _set(database: db.Db, request_id: str, status: str) -> None:
    await database.query("UPDATE bookings SET status = $1 WHERE id = $2", [status, request_id])


async def test_join_ask_posts_both_lines(database: db.Db) -> None:
    _teacher, _parent, request_id = await _asked(database)
    out = await post_join(database, request_id)
    assert len(out["chats"]) == 1
    [(coach_aud, coach_body), (others_aud, others_body)] = await _bodies(database, out["chats"][0])
    assert (coach_aud, others_aud) == ("coach", "others")
    assert coach_body == "Maya Join asked to join Advanced Group."
    assert others_body == "You asked to join Advanced Group."


async def test_join_answers_post_both_lines(database: db.Db) -> None:
    _teacher, _parent, request_id = await _asked(database)
    out = await post_join(database, request_id)
    await _set(database, request_id, "confirmed")
    await post_join(database, request_id)
    [(_a1, _b1), (_a2, _b2), (_a3, coach_body), (_a4, others_body)] = await _bodies(database, out["chats"][0])
    assert coach_body.startswith("You accepted Maya’s request to join Advanced Group on ") and coach_body.endswith(".")
    assert others_body.startswith("Alex accepted your request to join Advanced Group on ") and others_body.endswith(".")
    await _set(database, request_id, "waitlisted")
    await post_join(database, request_id)
    rows = await _bodies(database, out["chats"][0])
    assert rows[-2][1].startswith("You put Maya on the waitlist for Advanced Group on ")
    assert rows[-1][1].startswith("Alex put you on the waitlist for Advanced Group on ")
    await _set(database, request_id, "declined")
    await post_join(database, request_id)
    rows = await _bodies(database, out["chats"][0])
    assert rows[-2][1].startswith("You declined Maya’s request to join Advanced Group on ")
    assert rows[-1][1].startswith("Alex declined your request to join Advanced Group on ")
    await _set(database, request_id, "withdrawn")
    await post_join(database, request_id)
    rows = await _bodies(database, out["chats"][0])
    assert rows[-2][1].startswith("Maya took the request to join Advanced Group on ") and rows[-2][1].endswith(" back.")
    assert rows[-1][1].startswith("You took the request to join Advanced Group on ") and rows[-1][1].endswith(" back.")


async def test_join_child_names_the_child(database: db.Db) -> None:
    teacher = await world.coach("Alex Kid")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kid")
    leo = await world.junior(parent, "Leo Kid", 2017)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [leo["id"]])
    lesson = await world.lesson(teacher, title="Junior Development (10–14)", kind="group", audience="juniors", capacity=8)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[leo["id"]], method="cash")
    [row] = await database.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], leo["id"]])
    await _set(database, row["id"], "requested")
    out = await post_join(database, row["id"])
    [(_a1, coach_body), (_a2, others_body)] = await _bodies(database, out["chats"][0])
    assert coach_body == "Dave Kid asked to join Junior Development for Leo."
    assert others_body == "You asked to join Junior Development for Leo."
    await _set(database, row["id"], "confirmed")
    await post_join(database, row["id"])
    rows = await _bodies(database, out["chats"][0])
    assert rows[-1][1].startswith("Alex accepted your request for Leo to join Junior Development on ")


async def test_join_ended_is_silent_and_replays_dedupe(database: db.Db) -> None:
    _teacher, _parent, request_id = await _asked(database)
    out = await post_join(database, request_id)
    await _set(database, request_id, "superseded")
    assert await post_join(database, request_id) == {"chats": []}
    await _set(database, request_id, "requested")
    await post_join(database, request_id)
    assert len(await _bodies(database, out["chats"][0])) == 2


async def _confirmed_bodies(database: db.Db, teacher_name: str, parent_name: str, title: str, kind: str, junior: str | None = None) -> tuple:
    from app.domains.chat.service import group_events as occasions

    teacher = await world.coach(teacher_name)
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player(parent_name)
    lesson = await world.lesson(teacher, title=title, kind=kind, audience="all", capacity=1 if kind == "private" else 8)
    [session] = await database.query(
        "SELECT s.id, s.starts_at, o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.offering_id = $1 ORDER BY s.starts_at, s.id",
        [lesson["offering"]["id"]],
    )
    if junior:
        kid = await world.junior(parent, junior, 2016)
        player_id = kid["id"]
    else:
        [mine] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
        player_id = mine["id"]
    await world.booked(parent, session["id"], playerIds=[player_id], method="cash")
    [thread] = await database.query(
        "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'", [teacher["providerId"], parent["userId"]]
    )
    rows = await database.query(
        "SELECT audience, body FROM messages WHERE conversation_id = $1 AND update_kind = 'booking_confirmed' ORDER BY created_at, audience",
        [thread["id"]],
    )
    when = f"{occasions.dated(session['starts_at'], session['timezone'])} at {occasions.clock(session['starts_at'], session['timezone'])}"
    return [(r["audience"], r["body"]) for r in rows], when


async def test_class_booking_confirms_with_spot_sentence(database: db.Db) -> None:
    bodies, when = await _confirmed_bodies(database, "Alex Spot", "Maya Spot", "Adult Advanced Group (UTR 6–8)", "group")
    coach = [b for a, b in bodies if a == "coach"]
    others = [b for a, b in bodies if a == "others"]
    assert coach == [f"Maya’s spot in Adult Advanced Group is booked for {when}."]
    assert others == [f"Your spot in Adult Advanced Group with Alex is booked for {when}."]


async def test_class_booking_for_child_names_kid(database: db.Db) -> None:
    bodies, when = await _confirmed_bodies(database, "Alex Spot2", "Dave Spot2", "Little Aces (8–10)", "group", "Leo Spot2")
    coach = [b for a, b in bodies if a == "coach"]
    others = [b for a, b in bodies if a == "others"]
    assert coach == [f"Leo’s spot in Little Aces is booked for {when}."]
    assert others == [f"Leo’s spot in Little Aces with Alex is booked for {when}."]


async def test_private_booking_keeps_lesson_words(database: db.Db) -> None:
    bodies, when = await _confirmed_bodies(database, "Alex Priv", "Maya Priv", "Private", "private")
    coach = [b for a, b in bodies if a == "coach"]
    others = [b for a, b in bodies if a == "others"]
    assert coach == [f"Maya booked a private lesson for {when}."]
    assert others == [f"You booked a private lesson with Alex for {when}."]
