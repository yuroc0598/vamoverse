from app.core import db
from app.core.paging import PageRequest
from app.domains.chat.service.reading import list_messages
from app.domains.chat.service.threads import direct_thread
from app.domains.chat.service.updates import post_update
from tests import world


async def _invited(database: db.Db) -> tuple:
    teacher = await world.coach("Alex Invite")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Invite")
    noah = await world.junior(parent, "Noah Invite", 2015)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    lesson = await world.lesson(teacher, title="Invited", audience="juniors", capacity=6)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    made = await world.booked(parent, session["id"], playerIds=[noah["id"]], method="cash")
    [booking] = await database.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], noah["id"]])
    await database.query("UPDATE bookings SET status = 'invited' WHERE id = $1", [booking["id"]])
    thread_id = await direct_thread(database, teacher["providerId"], parent["userId"])
    await post_update(
        database,
        {
            "kind": "invite",
            "eventKey": f"invite:{booking['id']}:sent",
            "actor": "coach",
            "target": {"direct": {"providerId": teacher["providerId"], "familyUserId": parent["userId"]}},
            "params": {"family": "Dave", "item": "Invited", "coach": "Alex", "who": "Noah"},
            "subject": {"type": "booking", "id": booking["id"]},
        },
    )
    return teacher, parent, thread_id, booking["id"], made


async def test_invite_card_hangs_on_the_line(database: db.Db) -> None:
    teacher, parent, thread_id, booking_id, _made = await _invited(database)
    seen = await list_messages(database, parent, thread_id, PageRequest(20, "", None))
    [first] = [m for m in seen["messages"] if m["update"] is not None and m["update"]["kind"] == "invite"]
    card = first["update"]["invite"]
    assert (card["inviteId"], card["kind"], card["state"], card["allowed"]) == (booking_id, "group", "waiting", ["accept", "decline"])
    assert card["forPlayer"] == {"playerId": card["forPlayer"]["playerId"], "name": "Noah Invite"}
    assert card["bookingId"] == booking_id and card["registrationId"] is None
    coach_seen = await list_messages(database, teacher, thread_id, PageRequest(20, "", None))
    [coach_first] = [m for m in coach_seen["messages"] if m["update"] is not None and m["update"]["kind"] == "invite"]
    assert (coach_first["update"]["invite"]["state"], coach_first["update"]["invite"]["allowed"]) == ("waiting", ["cancel"])


async def test_invite_card_missing_booking_is_none(database: db.Db) -> None:
    _teacher, parent, thread_id, booking_id, _made = await _invited(database)
    await database.query("DELETE FROM bookings WHERE id = $1", [booking_id])
    seen = await list_messages(database, parent, thread_id, PageRequest(20, "", None))
    [first] = [m for m in seen["messages"] if m["update"] is not None and m["update"]["kind"] == "invite"]
    assert first["update"]["invite"] is None


async def test_invite_cancelled_line_names_this_invite_both_sides(database: db.Db) -> None:
    teacher, parent, thread_id, booking_id, _made = await _invited(database)
    await post_update(
        database,
        {
            "kind": "invite",
            "eventKey": f"invite:{booking_id}:cancelled",
            "actor": "coach",
            "target": {"direct": {"providerId": teacher["providerId"], "familyUserId": parent["userId"]}},
            "params": {"family": "Dave", "item": "Invited", "coach": "Alex", "who": "Noah", "state": "cancelled"},
            "subject": {"type": "booking", "id": booking_id},
        },
    )
    seen = await list_messages(database, parent, thread_id, PageRequest(20, "", None))
    [line] = [m for m in seen["messages"] if m["update"] is not None and m["update"]["kind"] == "invite" and "cancelled" in (m["body"] or "")]
    assert line["body"] == "Alex cancelled this invite."
    coach_seen = await list_messages(database, teacher, thread_id, PageRequest(20, "", None))
    [coach_line] = [m for m in coach_seen["messages"] if m["update"] is not None and m["update"]["kind"] == "invite" and "cancelled" in (m["body"] or "")]
    assert coach_line["body"] == "You cancelled this invite."


async def test_invite_cancelled_posts_grey_line_both_sides(database: db.Db) -> None:
    teacher, parent, thread_id, booking_id, _made = await _invited(database)
    await post_update(
        database,
        {
            "kind": "invite_cancelled",
            "eventKey": f"invite_cancelled:{booking_id}:cancelled",
            "actor": "coach",
            "target": {"direct": {"providerId": teacher["providerId"], "familyUserId": parent["userId"]}},
            "params": {"coach": "Alex", "when": "Thu, Dec 3 at 7 PM", "coachId": teacher["userId"]},
            "subject": {"type": "booking", "id": booking_id},
        },
    )
    seen = await list_messages(database, parent, thread_id, PageRequest(20, "", None))
    [line] = [m for m in seen["messages"] if m["update"] is not None and m["update"]["kind"] == "invite_cancelled"]
    assert line["body"] == "Alex cancelled the invitation for Thu, Dec 3 at 7 PM."
    assert line["update"]["action"] == {"label": "View invite", "path": f"/b/{booking_id}"}
    coach_seen = await list_messages(database, teacher, thread_id, PageRequest(20, "", None))
    [coach_line] = [m for m in coach_seen["messages"] if m["update"] is not None and m["update"]["kind"] == "invite_cancelled"]
    assert coach_line["body"] == "You cancelled the invitation for Thu, Dec 3 at 7 PM."
