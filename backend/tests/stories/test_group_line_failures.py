from typing import Any

import httpx
import pytest

from app.core import db
from app.domains.chat.service import group_events
from tests.stories.test_group_move_lines import _move, _world


async def _lines(thread_id: str) -> int:
    [row] = await db.db.query("SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'update'", [thread_id])
    return row["n"]


async def _starts(session_id: str) -> Any:
    [row] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    return row["starts_at"]


async def test_a_lesson_moves_even_when_its_line_in_the_chat_cannot_be_written(
    api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    w = await _world(api)
    before, write = await _starts(w["session_id"]), group_events.post_update

    async def _breaks(t: db.Db, update: Any) -> Any:
        await write(t, update)
        raise RuntimeError("no more space")

    monkeypatch.setattr(group_events, "post_update", _breaks)
    moved = await _move(api, w["coach"], w["session_id"], {"startTime": "19:30"})
    assert moved.status_code == 200, moved.text[:200]
    assert await _starts(w["session_id"]) != before
    assert await _lines(w["thread_id"]) == 0
    logged = capsys.readouterr()
    assert "group_system_line_failed" in logged.out + logged.err
    monkeypatch.setattr(group_events, "post_update", write)
    assert (await _move(api, w["coach"], w["session_id"], {"startTime": "20:00"})).status_code == 200
    assert await _lines(w["thread_id"]) == 3
