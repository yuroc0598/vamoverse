from __future__ import annotations

from app.core import db
from app.core.paging import PageRequest
from app.domains.chat.service.reading import list_messages
from app.domains.chat.service.threads import offering_thread
from app.domains.chat.service.updates import post_update
from tests import world


async def _label(database: db.Db, teacher: dict, parent: dict, kind: str, thread_id: str) -> str:
    lesson = await world.lesson(teacher, title=f"Label {kind}", kind=kind, audience="all", capacity=1 if kind == "private" else 8)
    [s] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    await post_update(
        database,
        {
            "kind": "lesson_cancelled",  # type: ignore[typeddict-item]
            "eventKey": f"lesson_cancelled:{s['id']}:lbl-{kind}",
            "actor": "coach",  # type: ignore[typeddict-item]
            "target": {"conversationId": thread_id},
            "params": {"coach": "Alex", "title": f"Label {kind}", "day": "Mon"},
            "subject": {"type": "session", "id": s["id"]},  # type: ignore[typeddict-item]
            "recipients": [parent["userId"]],
        },
    )
    seen = await list_messages(database, parent, thread_id, PageRequest(10, "", None))
    [message] = [m for m in seen["messages"] if m["update"] is not None and f"Label {kind}" in (m.get("body") or "")]
    action = message["update"]["action"]
    assert action is not None
    return action["label"]


async def test_cancelled_line_names_sessions_and_classes(database: db.Db) -> None:
    teacher = await world.coach("Alex Label")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Label")
    home = await world.lesson(teacher, title="Label home", kind="group", audience="all", capacity=8)
    [hs] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [home["offering"]["id"]])
    await world.booked(parent, hs["id"], method="cash")
    thread_id = await offering_thread(database, teacher["providerId"], home["offering"]["id"])
    assert await _label(database, teacher, parent, "hitting", thread_id) == "View session"
    assert await _label(database, teacher, parent, "group", thread_id) == "View class"
    assert await _label(database, teacher, parent, "private", thread_id) == "View lesson"
