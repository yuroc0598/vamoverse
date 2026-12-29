from app.core import db
from app.domains.bookings.service import booking_updates as updates
from app.domains.bookings.service import booking_updates_waitlist as waitlist_updates
from app.domains.chat.service.threads import direct_thread
from tests import world


async def _world(database: db.Db) -> dict:
    coach = await world.coach("Coach Rivera")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    parent = await world.player("Dave Kim")
    kid = await world.junior(parent, "Noah Kim", 2016)
    await database.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    offering = await world.lesson(coach, kind="private", title="Private lesson", capacity=1, audience="all", startDate=world.in_days(2), startTime="17:00")
    rows = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [offering["offering"]["id"]])
    session_id = rows[0]["id"]
    booked = await world.booked(parent, session_id, playerIds=[kid["id"]])
    thread_id = await direct_thread(database, coach["providerId"], parent["userId"])
    [sess] = await database.query(
        "SELECT s.starts_at AS s, o.timezone AS tz FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1",
        [session_id],
    )
    lite = {
        "id": booked["booking"]["id"],
        "providerId": coach["providerId"],
        "playerId": kid["id"],
        "playerName": "Noah Kim",
        "bookedByUserId": parent["userId"],
    }
    session = {
        "providerId": coach["providerId"],
        "providerName": "Coach Rivera",
        "kind": "private",
        "title": "Private lesson",
        "startsAt": sess["s"],
        "timezone": sess["tz"],
    }
    return {"coach": coach, "parent": parent, "thread_id": thread_id, "lite": lite, "session": session}


async def _count(database: db.Db, thread_id: str) -> int:
    [row] = await database.query("SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'update'", [thread_id])
    return row["n"]


async def test_same_action_twice_posts_one_line_per_kind(database: db.Db) -> None:
    w = await _world(database)
    lite, session, thread_id = w["lite"], w["session"], w["thread_id"]
    await updates.post_booking_confirmed_update(database, lite, session, "family")
    await updates.post_booking_confirmed_update(database, lite, session, "family")
    assert await _count(database, thread_id) == 2
    lines = await database.query(
        "SELECT audience, body, title FROM messages WHERE conversation_id = $1"
        " AND kind = 'update' AND update_kind = 'booking_confirmed' ORDER BY created_at, audience",
        [thread_id],
    )
    assert [(row["audience"], row["title"]) for row in lines] == [("coach", "Booking confirmed"), ("others", "Booking confirmed")]
    assert "Dave booked Noah’s private lesson for" in lines[0]["body"]
    assert "You booked Noah’s private lesson with Coach" in lines[1]["body"]
    await updates.post_booking_cancelled_update(database, lite, session)
    await updates.post_booking_cancelled_update(database, lite, session)
    assert await _count(database, thread_id) == 4
    await updates.post_invite_update(database, lite, session)
    await updates.post_invite_update(database, lite, session)
    assert await _count(database, thread_id) == 6
    await updates.post_payment_sent_update(database, lite, session, 9000, "venmo", 1700000000000)
    await updates.post_payment_sent_update(database, lite, session, 9000, "venmo", 1700000000000)
    assert await _count(database, thread_id) == 8
    await waitlist_updates.post_waitlist_update(database, lite, session, 2)
    await waitlist_updates.post_waitlist_update(database, lite, session, 2)
    assert await _count(database, thread_id) == 10
    await updates.post_refund_update(database, lite, session, 9000, "refund-1")
    await updates.post_refund_update(database, lite, session, 9000, "refund-1")
    assert await _count(database, thread_id) == 12
    await updates.post_payment_remind_update(database, lite, session, 9000, "manual-1", "Dave Kim")
    await updates.post_payment_remind_update(database, lite, session, 9000, "manual-1", "Dave Kim")
    assert await _count(database, thread_id) == 14


async def test_payment_received_keeps_one_line_per_booking(database: db.Db) -> None:
    w = await _world(database)
    received_session = {
        "providerId": w["coach"]["providerId"],
        "providerName": "Coach Rivera",
        "title": "Private lesson",
        "startsAt": w["session"]["startsAt"],
        "timezone": w["session"]["timezone"],
    }
    await updates.post_payment_received_update(database, w["lite"], received_session, 9000, "receipt-1")
    received_session = {
        "providerId": w["coach"]["providerId"],
        "providerName": "Coach Rivera",
        "title": "Private lesson",
        "startsAt": w["session"]["startsAt"],
        "timezone": w["session"]["timezone"],
    }
    await updates.post_payment_received_update(database, w["lite"], received_session, 9000, "receipt-1")
    lines = await database.query(
        "SELECT audience, body FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'payment_received' ORDER BY audience",
        [w["thread_id"]],
    )
    assert [(row["audience"], row["body"]) for row in lines] == [
        ("coach", f"You got $90 from Dave for Noah’s spot in Private lesson, {world.day_text(2)}."),
        ("others", f"Coach got your $90 for Noah’s spot in Private lesson, {world.day_text(2)}."),
    ]
