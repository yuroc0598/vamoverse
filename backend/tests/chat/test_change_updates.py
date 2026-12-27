import pytest

from app.core import db
from app.core.paging import PageRequest
from app.domains.chat.service.message_extras import chat_mode_body, ref_names, substitute
from app.domains.chat.service.reading import list_messages
from app.domains.chat.service.threads import direct_thread, offering_thread, session_thread, sync_members
from app.domains.chat.service.updates import post_update
from tests import world


async def _direct(database: db.Db) -> tuple:
    teacher = await world.coach("Coach Ask")
    family = await world.player("Dave Ask")
    provider_id = teacher["providerId"]
    assert provider_id is not None
    thread_id = await direct_thread(database, provider_id, family["userId"])
    await database.query(
        "INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3) ON CONFLICT DO NOTHING",
        [thread_id, teacher["userId"], family["userId"]],
    )
    return teacher, family, thread_id


async def test_change_request_posts_both_lines_with_refs(database: db.Db) -> None:
    teacher, family, thread_id = await _direct(database)
    out = await post_update(
        database,
        {
            "kind": "change_request",
            "eventKey": "change_request:chg_1:ask",
            "actor": "coach",
            "target": {"direct": {"providerId": teacher["providerId"], "familyUserId": family["userId"]}},
            "params": {
                "asker": "Alex",
                "verb": "asked to move",
                "item": "Noah’s Clinic",
                "itemSelf": "Noah’s Clinic",
                "askerId": teacher["userId"],
                "tail": "from 4–5 PM to 5–6 PM on Tue, Dec 8",
            },
            "subject": {"type": "change", "id": "chg_1"},
        },
    )
    assert out == {"posted": ["coach", "others"], "skipped": None}
    rows = await database.query("SELECT audience, body, update_refs AS refs FROM messages WHERE conversation_id = $1 ORDER BY audience", [thread_id])
    assert [(r["audience"], r["body"]) for r in rows] == [
        ("coach", "You asked to move Noah’s Clinic from 4–5 PM to 5–6 PM on Tue, Dec 8."),
        ("others", "Alex asked to move Noah’s Clinic from 4–5 PM to 5–6 PM on Tue, Dec 8."),
    ]
    assert rows[0]["refs"] == {"persons": [{"userId": teacher["userId"], "written": "Alex"}]}


async def test_change_lines_follow_a_new_name(database: db.Db) -> None:
    teacher, family, thread_id = await _direct(database)
    await post_update(
        database,
        {
            "kind": "change_answer",
            "eventKey": "change_answer:chg_1:ans",
            "actor": "family",
            "target": {"direct": {"providerId": teacher["providerId"], "familyUserId": family["userId"]}},
            "params": {"who": "Dave", "answer": "accepted. The lesson moves", "answerSelf": "accepted. The lesson moves", "whoId": family["userId"]},
            "subject": {"type": "change", "id": "chg_1"},
        },
    )
    await database.query("UPDATE users SET display_name = $2 WHERE id = $1", [family["userId"], "David Ask"])
    coach_seen = await list_messages(database, teacher, thread_id, PageRequest(20, "", None))
    assert [m["body"] for m in coach_seen["messages"]] == ["David accepted. The lesson moves."]
    family_seen = await list_messages(database, family, thread_id, PageRequest(20, "", None))
    assert [m["body"] for m in family_seen["messages"]] == ["You accepted. The lesson moves."]


async def test_change_request_reaches_a_class_chat(database: db.Db) -> None:
    teacher = await world.coach("Coach Class")
    await world.lesson(teacher)
    provider_id = teacher["providerId"]
    assert provider_id is not None
    [offering] = await database.query("SELECT id FROM offerings WHERE provider_id = $1", [provider_id])
    thread_id = await offering_thread(database, provider_id, offering["id"])
    family = await world.player("Fran Class")
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [offering["id"]])
    await world.booked(family, session["id"])
    await database.query(
        "INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3) ON CONFLICT DO NOTHING",
        [thread_id, teacher["userId"], family["userId"]],
    )
    out = await post_update(
        database,
        {
            "kind": "change_request",
            "eventKey": "change_request:chg_2:ask",
            "actor": "coach",
            "target": {"conversationId": thread_id},
            "recipients": [family["userId"]],
            "params": {
                "asker": "Alex",
                "verb": "asked to move",
                "item": "Noah’s Clinic",
                "itemSelf": "Noah’s Clinic",
                "askerId": teacher["userId"],
                "tail": "from 4–5 PM to 5–6 PM on Tue, Dec 8",
            },
            "subject": {"type": "change", "id": "chg_2"},
        },
    )
    assert out["posted"] == ["coach", "others"]
    with pytest.raises(ValueError, match="cannot carry money"):
        await post_update(
            database,
            {
                "kind": "change_answer",
                "eventKey": "change_answer:chg_2:ans",
                "actor": "coach",
                "target": {"conversationId": thread_id},
                "recipients": [family["userId"]],
                "params": {"who": "Alex", "answer": "accepted. You get $5 back", "answerSelf": "accepted. You get $5 back", "whoId": teacher["userId"]},
                "subject": {"type": "change", "id": "chg_2"},
            },
        )


def test_chat_mode_line_renders_you_or_first_name() -> None:
    assert chat_mode_body("{coach} changed this to one chat per date.", True, "Alex Rivera") == "You changed this to one chat per date."
    assert chat_mode_body("{coach} changed this to one chat per date.", False, "Alex Rivera") == "Alex changed this to one chat per date."
    assert chat_mode_body("{coach} changed this to one chat per date.", False, None) == "Someone changed this to one chat per date."


async def test_ref_names_and_substitute(database: db.Db) -> None:
    person = await world.player("Nina Sub")
    viewer = await world.player("Victor View")
    rows = [{"id": "m1", "updateRefs": {"persons": [{"userId": person["userId"], "written": "Nina"}]}}]
    assert await ref_names(database, viewer["userId"], rows) == {"m1": {"Nina": "Nina"}}
    await database.query("UPDATE users SET display_name = $2 WHERE id = $1", [person["userId"], "Nina Subling"])
    assert substitute("Nina asks to change the time.", (await ref_names(database, viewer["userId"], rows))["m1"]) == "Nina asks to change the time."
    await database.query("UPDATE users SET display_name = $2 WHERE id = $1", [person["userId"], "Tina Subling"])
    assert substitute("Nina asks to change the time.", (await ref_names(database, viewer["userId"], rows))["m1"]) == "Tina asks to change the time."


async def test_no_show_booking_keeps_chat_membership(database: db.Db) -> None:
    teacher = await world.coach("Coach Show")
    made = await world.lesson(teacher)
    [session] = await database.query(
        "SELECT s.id, s.starts_at, o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.offering_id = $1", [made["offering"]["id"]]
    )
    player = await world.player("Pia Show")
    booked = await world.booked(player, session["id"])
    await database.query("UPDATE bookings SET status = 'no_show' WHERE id = $1", [booked["booking"]["id"]])
    thread_id = await session_thread(
        database,
        {
            "id": session["id"],
            "offeringId": made["offering"]["id"],
            "providerId": teacher["providerId"],
            "title": "Clinic",
            "audience": "adults",
            "startsAt": session["starts_at"],
            "timezone": session["timezone"],
        },
    )
    await sync_members(database, thread_id, "offering")
    seated = await database.query(
        "SELECT user_id FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL", [thread_id, player["userId"]]
    )
    assert seated != []
