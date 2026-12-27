from app.core import db
from app.core.ids import new_id
from app.core.paging import PageRequest
from app.domains.chat.service.lessons import post_lesson_request
from app.domains.chat.service.reading import list_messages
from tests import world


async def _request(database: db.Db) -> tuple:
    teacher = await world.coach("Alex Lesson")
    parent = await world.player("Maya Lesson")
    [player] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    [row] = await database.query(
        "INSERT INTO lesson_requests (id, coach_provider_id, player_id, booked_by_user_id, status) VALUES ($1, $2, $3, $4, 'requested') RETURNING id",
        [new_id("lrq"), teacher["providerId"], player["id"], parent["userId"]],
    )
    return teacher, parent, row["id"]


async def _bodies(database: db.Db, thread_id: str) -> list[tuple]:
    rows = await database.query("SELECT audience, body FROM messages WHERE conversation_id = $1 ORDER BY created_at, audience", [thread_id])
    return [(r["audience"], r["body"]) for r in rows]


async def test_post_lesson_request_posts_ask_with_card(database: db.Db) -> None:
    _teacher, parent, request_id = await _request(database)
    out = await post_lesson_request(database, request_id)
    assert len(out["chats"]) == 1
    assert await _bodies(database, out["chats"][0]) == [
        ("coach", "Maya Lesson asked for a private lesson."),
        ("others", "You asked for a private lesson."),
    ]
    seen = await list_messages(database, parent, out["chats"][0], PageRequest(20, "", None))
    [line] = [m for m in seen["messages"] if m["update"] is not None]
    assert line["update"]["kind"] == "lesson_request"
    assert line["update"]["lessonRequest"] is not None
    out = await post_lesson_request(database, request_id)
    assert len(await _bodies(database, out["chats"][0])) == 2


async def test_post_lesson_request_only_newest_carries_card(database: db.Db) -> None:
    teacher, _parent, request_id = await _request(database)
    first = await post_lesson_request(database, request_id)
    await database.query("UPDATE lesson_requests SET status = 'waitlisted' WHERE id = $1", [request_id])
    second = await post_lesson_request(database, request_id)
    assert second["chats"] == first["chats"]
    seen = await list_messages(database, teacher, first["chats"][0], PageRequest(20, "", None))
    updates = [m["update"] for m in seen["messages"] if m["update"] is not None]
    assert [u["lessonRequest"] is not None for u in updates] == [False, True]
    assert updates[1]["kind"] == "lesson_request"


async def test_post_lesson_request_after_block_posts_nothing(database: db.Db) -> None:
    teacher, parent, request_id = await _request(database)
    await database.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [parent["userId"], teacher["userId"]])
    out = await post_lesson_request(database, request_id)
    assert out == {"chats": []}
    assert await database.query("SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2", [teacher["providerId"], parent["userId"]]) == []


async def test_post_lesson_request_ux_lines(database: db.Db) -> None:
    _t, _p, request_id = await _request(database)
    first = await post_lesson_request(database, request_id)
    await database.query("UPDATE lesson_requests SET status = 'waitlisted' WHERE id = $1", [request_id])
    await post_lesson_request(database, request_id)
    assert await _bodies(database, first["chats"][0]) == [
        ("coach", "Maya Lesson asked for a private lesson."),
        ("others", "You asked for a private lesson."),
        ("coach", "You put Maya on the waitlist for a private lesson."),
        ("others", "Alex put you on the waitlist for a private lesson."),
    ]


async def test_post_lesson_request_declined_and_taken_back(database: db.Db) -> None:
    _teacher, _parent, request_id = await _request(database)
    first = await post_lesson_request(database, request_id)
    await database.query("UPDATE lesson_requests SET status = 'declined' WHERE id = $1", [request_id])
    await post_lesson_request(database, request_id)
    [player] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [_parent["userId"]])
    [row] = await database.query(
        "INSERT INTO lesson_requests (id, coach_provider_id, player_id, booked_by_user_id, status) VALUES ($1, $2, $3, $4, 'withdrawn') RETURNING id",
        [new_id("lrq"), _teacher["providerId"], player["id"], _parent["userId"]],
    )
    await post_lesson_request(database, row["id"])
    assert await _bodies(database, first["chats"][0]) == [
        ("coach", "Maya Lesson asked for a private lesson."),
        ("others", "You asked for a private lesson."),
        ("coach", "You declined Maya’s request for a private lesson."),
        ("others", "Alex declined your request for a private lesson."),
        ("coach", "Maya took the request for a private lesson back."),
        ("others", "You took the request for a private lesson back."),
    ]


async def test_post_lesson_request_invited_and_booked_post_nothing(database: db.Db) -> None:
    _teacher, _parent, request_id = await _request(database)
    first = await post_lesson_request(database, request_id)
    for status in ("invited", "accepted"):
        await database.query("UPDATE lesson_requests SET status = $1 WHERE id = $2", [status, request_id])
        out = await post_lesson_request(database, request_id)
        assert out == {"chats": []}
    assert len(await _bodies(database, first["chats"][0])) == 2


async def test_post_lesson_request_child_and_hitting(database: db.Db) -> None:
    teacher = await world.coach("Alex Kid")
    parent = await world.player("Dave Kid")
    kid = await world.junior(parent, "Noah Kid", 2016)
    [row] = await database.query(
        "INSERT INTO lesson_requests (id, coach_provider_id, player_id, booked_by_user_id, status, kind)"
        " VALUES ($1, $2, $3, $4, 'requested', 'hitting') RETURNING id",
        [new_id("lrq"), teacher["providerId"], kid["id"], parent["userId"]],
    )
    first = await post_lesson_request(database, row["id"])
    await database.query("UPDATE lesson_requests SET status = 'waitlisted' WHERE id = $1", [row["id"]])
    await post_lesson_request(database, row["id"])
    assert await _bodies(database, first["chats"][0]) == [
        ("coach", "Dave Kid asked for a hitting session for Noah."),
        ("others", "You asked for a hitting session for Noah."),
        ("coach", "You put Noah on the waitlist for a hitting session."),
        ("others", "Alex put Noah on the waitlist for a hitting session."),
    ]


async def test_post_lesson_request_removed_names_off_waitlist(database: db.Db) -> None:
    _t, _p, request_id = await _request(database)
    first = await post_lesson_request(database, request_id)
    await database.query("UPDATE lesson_requests SET status = 'waitlisted' WHERE id = $1", [request_id])
    await post_lesson_request(database, request_id)
    await database.query("UPDATE lesson_requests SET status = 'removed' WHERE id = $1", [request_id])
    await post_lesson_request(database, request_id)
    assert await _bodies(database, first["chats"][0]) == [
        ("coach", "Maya Lesson asked for a private lesson."),
        ("others", "You asked for a private lesson."),
        ("coach", "You put Maya on the waitlist for a private lesson."),
        ("others", "Alex put you on the waitlist for a private lesson."),
        ("coach", "You took Maya off the waitlist for a private lesson."),
        ("others", "Alex took you off the waitlist for a private lesson."),
    ]
