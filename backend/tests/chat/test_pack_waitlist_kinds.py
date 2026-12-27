from app.core import db
from app.core.paging import PageRequest
from app.domains.chat.service.reading import list_messages
from app.domains.chat.service.threads import direct_thread
from app.domains.chat.service.updates import post_update
from tests import world


async def _direct(database: db.Db) -> tuple:
    teacher = await world.coach("Alex Pack")
    family = await world.player("Maya Pack")
    assert teacher["providerId"] is not None
    thread_id = await direct_thread(database, teacher["providerId"], family["userId"])
    await database.query(
        "INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3) ON CONFLICT DO NOTHING",
        [thread_id, teacher["userId"], family["userId"]],
    )
    return teacher, family, thread_id


async def _bodies(database: db.Db, thread_id: str) -> list[tuple]:
    rows = await database.query("SELECT audience, body FROM messages WHERE conversation_id = $1 ORDER BY created_at, audience", [thread_id])
    return [(r["audience"], r["body"]) for r in rows]


async def _update_of(database: db.Db, viewer: dict, thread_id: str) -> dict:
    seen = await list_messages(database, viewer, thread_id, PageRequest(20, "", None))
    [first] = [m for m in seen["messages"] if m["update"] is not None]
    return first["update"]


async def test_pack_bought_posts_lines_and_payment_button(database: db.Db) -> None:
    teacher, family, thread_id = await _direct(database)
    out = await post_update(
        database,
        {
            "kind": "pack_bought",
            "eventKey": "pack_bought:pur_1:paid",
            "actor": "family",
            "target": {"direct": {"providerId": teacher["providerId"], "familyUserId": family["userId"]}},
            "params": {"who": "Maya", "item": "6 group lessons", "whoId": family["userId"]},
            "subject": {"type": "purchase", "id": "pur_1"},
        },
    )
    assert out == {"posted": ["coach", "others"], "skipped": None}
    assert await _bodies(database, thread_id) == [
        ("coach", "Maya bought 6 group lessons."),
        ("others", "You bought 6 group lessons."),
    ]
    update = await _update_of(database, family, thread_id)
    assert (update["action"]["label"], update["action"]["path"]) == ("View payment", "/money")


async def test_pack_bought_cash_names_amount(database: db.Db) -> None:
    teacher, family, thread_id = await _direct(database)
    await post_update(
        database,
        {
            "kind": "pack_bought_cash",
            "eventKey": "pack_bought_cash:pur_2:paid",
            "actor": "family",
            "target": {"direct": {"providerId": teacher["providerId"], "familyUserId": family["userId"]}},
            "params": {"who": "Maya", "item": "6 group lessons", "amount": "$800", "whoId": family["userId"]},
            "subject": {"type": "purchase", "id": "pur_2"},
        },
    )
    assert await _bodies(database, thread_id) == [
        ("coach", "Maya bought 6 group lessons and pays $800 in cash."),
        ("others", "You bought 6 group lessons and pay $800 in cash."),
    ]


async def test_waitlist_left_posts_lines_and_class_button(database: db.Db) -> None:
    teacher = await world.coach("Alex Wait")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    family = await world.player("Priya Wait")
    assert teacher["providerId"] is not None
    thread_id = await direct_thread(database, teacher["providerId"], family["userId"])
    await database.query(
        "INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3) ON CONFLICT DO NOTHING",
        [thread_id, teacher["userId"], family["userId"]],
    )
    lesson = await world.lesson(teacher, title="Saturday Match Play", kind="group", capacity=4, priceCents=0)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    out = await post_update(
        database,
        {
            "kind": "waitlist_left",
            "eventKey": f"waitlist_left:{session['id']}:req_1",
            "actor": "family",
            "target": {"direct": {"providerId": teacher["providerId"], "familyUserId": family["userId"]}},
            "params": {"who": "Priya", "item": "Saturday Match Play", "day": "Sat, Dec 5", "whoId": family["userId"]},
            "subject": {"type": "session", "id": session["id"]},
        },
    )
    assert out == {"posted": ["coach", "others"], "skipped": None}
    assert await _bodies(database, thread_id) == [
        ("coach", "Priya left the waitlist for Saturday Match Play on Sat, Dec 5."),
        ("others", "You left the waitlist for Saturday Match Play on Sat, Dec 5."),
    ]
    update = await _update_of(database, family, thread_id)
    assert (update["action"]["label"], update["action"]["path"]) == ("View class", f"/s/{session['id']}")
    update = await _update_of(database, teacher, thread_id)
    assert (update["action"]["label"], update["action"]["path"]) == ("View class", f"/sessions/{session['id']}")
    again = await post_update(
        database,
        {
            "kind": "waitlist_left",
            "eventKey": f"waitlist_left:{session['id']}:req_1",
            "actor": "family",
            "target": {"direct": {"providerId": teacher["providerId"], "familyUserId": family["userId"]}},
            "params": {"who": "Priya", "item": "Saturday Match Play", "day": "Sat, Dec 5", "whoId": family["userId"]},
            "subject": {"type": "session", "id": session["id"]},
        },
    )
    assert again["posted"] == []
    assert len(await _bodies(database, thread_id)) == 2


async def test_waitlist_left_for_child_names_the_waiter(database: db.Db) -> None:
    teacher = await world.coach("Alex Wait")
    family = await world.player("Dave Wait")
    noah = await world.junior(family, "Noah Wait", 2015)
    assert teacher["providerId"] is not None
    thread_id = await direct_thread(database, teacher["providerId"], family["userId"])
    await post_update(
        database,
        {
            "kind": "waitlist_left",
            "eventKey": "waitlist_left:ses_1:bkg_1",
            "actor": "family",
            "target": {"direct": {"providerId": teacher["providerId"], "familyUserId": family["userId"]}},
            "params": {"who": "Dave", "item": "Saturday Match Play", "day": "Sat, Dec 5", "whoId": family["userId"], "kid": "Noah", "kidId": noah["id"]},
            "subject": {"type": "session", "id": "ses_1"},
        },
    )
    assert await _bodies(database, thread_id) == [
        ("coach", "Dave took Noah off the waitlist for Saturday Match Play on Sat, Dec 5."),
        ("others", "You took Noah off the waitlist for Saturday Match Play on Sat, Dec 5."),
    ]


async def test_dead_booking_line_has_no_button(database: db.Db) -> None:
    teacher, family, thread_id = await _direct(database)
    await post_update(
        database,
        {
            "kind": "booking_confirmed",
            "eventKey": "booking_confirmed:bkg_dead000000000000000000000001:confirmed",
            "actor": "coach",
            "target": {"direct": {"providerId": teacher["providerId"], "familyUserId": family["userId"]}},
            "params": {"family": "Maya", "item": "Paths", "coach": "Alex", "when": "soon"},
            "subject": {"type": "booking", "id": "bkg_dead000000000000000000000001"},
        },
    )
    seen = await list_messages(database, family, thread_id, PageRequest(20, "", None))
    [line] = [m for m in seen["messages"] if m["update"] is not None]
    assert line["update"]["action"] is None
    coach_seen = await list_messages(database, teacher, thread_id, PageRequest(20, "", None))
    [coach_line] = [m for m in coach_seen["messages"] if m["update"] is not None]
    assert coach_line["update"]["action"] is None


async def test_waitlist_join_for_child_names_the_waiter(database: db.Db) -> None:
    teacher = await world.coach("Alex Join")
    family = await world.player("Dave Join")
    noah = await world.junior(family, "Noah Join", 2015)
    assert teacher["providerId"] is not None
    thread_id = await direct_thread(database, teacher["providerId"], family["userId"])
    await post_update(
        database,
        {
            "kind": "waitlist",
            "eventKey": "waitlist:bkg_1:spot",
            "actor": "system",
            "target": {"direct": {"providerId": teacher["providerId"], "familyUserId": family["userId"]}},
            "params": {"family": "Dave", "position": "1", "item": "Clinic", "kid": "Noah", "kidId": noah["id"]},
            "subject": {"type": "booking", "id": "bkg_1"},
        },
    )
    assert await _bodies(database, thread_id) == [
        ("coach", "Noah is #1 on the waitlist for Clinic."),
        ("others", "Noah is #1 on the waitlist for Clinic."),
    ]


async def test_waitlist_join_with_day_names_date(database: db.Db) -> None:
    teacher = await world.coach("Alex Day")
    family = await world.player("Priya Day")
    assert teacher["providerId"] is not None
    thread_id = await direct_thread(database, teacher["providerId"], family["userId"])
    await post_update(
        database,
        {
            "kind": "waitlist",
            "eventKey": "waitlist:bkg_2:spot",
            "actor": "system",
            "target": {"direct": {"providerId": teacher["providerId"], "familyUserId": family["userId"]}},
            "params": {"family": "Priya", "position": "3", "item": "Saturday Match Play", "day": "Sat, Dec 5"},
            "subject": {"type": "booking", "id": "bkg_2"},
        },
    )
    assert await _bodies(database, thread_id) == [
        ("coach", "Priya is #3 on the waitlist for Saturday Match Play on Sat, Dec 5."),
        ("others", "You’re #3 on the waitlist for Saturday Match Play on Sat, Dec 5."),
    ]
