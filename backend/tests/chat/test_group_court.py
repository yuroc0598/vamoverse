from app.core import db
from app.core.db import tx
from app.domains.chat.service import group_events
from app.domains.chat.service.threads import offering_thread, session_thread
from tests import world

TITLE = "Junior Development (10–14)"


async def _cast(database: db.Db) -> dict:
    teacher = await world.coach("Alex Rivera")
    parent = await world.player("Dave Kim")
    lesson = await world.lesson(teacher, title=TITLE, kind="group", audience="adults", capacity=8, startTime="18:00")
    [session] = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    await world.booked(parent, session["id"], playerIds=[mine["id"]], method="cash")
    general = await offering_thread(database, teacher["providerId"], lesson["offering"]["id"])
    dated = await session_thread(
        database,
        {
            "id": session["id"],
            "offeringId": lesson["offering"]["id"],
            "providerId": teacher["providerId"],
            "title": TITLE,
            "audience": "adults",
            "startsAt": session["starts_at"],
            "timezone": "America/Los_Angeles",
        },
    )
    return {
        "general": general,
        "dated": dated,
        "session": {
            "id": session["id"],
            "offeringId": lesson["offering"]["id"],
            "title": TITLE,
            "providerName": "Alex Rivera",
            "timezone": "America/Los_Angeles",
            "startsAt": session["starts_at"],
        },
    }


async def _bodies(thread_id: str) -> list[str]:
    rows = await db.db.query("SELECT body FROM messages WHERE conversation_id = $1 ORDER BY created_at", [thread_id])
    return [r["body"] for r in rows]


async def test_offering_line_once_in_general_chat(database: db.Db) -> None:
    part = await _cast(database)
    async with tx() as t:
        out = await group_events.post_group_court_changed(t, part["session"], "Central Park Courts", "Central Park Courts", offering_wide=True)
    assert out["status"] == "posted"
    assert f"Alex moved {TITLE} to Central Park Courts." in await _bodies(part["general"])
    assert await _bodies(part["dated"]) == []


async def test_offering_named_court_keeps_place(database: db.Db) -> None:
    part = await _cast(database)
    async with tx() as t:
        await group_events.post_group_court_changed(t, part["session"], "Court 4", "Fremont Tennis Center", offering_wide=True)
    assert f"Alex moved {TITLE} to Court 4 at Fremont Tennis Center." in await _bodies(part["general"])


async def test_single_date_drops_double_name(database: db.Db) -> None:
    part = await _cast(database)
    async with tx() as t:
        out = await group_events.post_group_court_changed(t, part["session"], "Central Park Courts", "Central Park Courts")
    assert out["status"] == "posted"
    [line] = [b for b in await _bodies(part["dated"]) if b.startswith("Alex moved")]
    assert line.endswith(f"{TITLE} to Central Park Courts.")
    assert " at Central Park Courts" not in line
    assert await _bodies(part["general"]) == []
