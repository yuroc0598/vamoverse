import datetime

import httpx
import pytest

from app.core import db
from app.domains.todo.service import todo_completion
from tests.api.test_v1_todo_movewords import _new
from tests.stories.test_day_move import _camp_with_regs, _no_swallowed_alias_failure  # noqa: F401


async def _lines(api: httpx.AsyncClient, phone: dict[str, str], change_id: str) -> list[str]:
    seen = (await api.get("/v1/todo/thread?includeDone=true", headers=phone)).json()
    return [i["outcome"] for i in seen["done"] if i["id"].startswith(f"move_request:{change_id}")]


async def test_a_camp_day_isnt_moved_before_everybody_has_answered(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, camp, maya, maya_player, sam, sam_player = await _camp_with_regs(api)
    event_id, day_id = camp["event"]["id"], camp["days"][0]["id"]
    wish = {"date": (datetime.date.today() + datetime.timedelta(days=9)).isoformat(), "startTime": "15:00", "endTime": "18:00"}
    look = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/move-preview", headers=coach, json={"wish": wish})
    path = f"/v1/host/events/{event_id}/days/{day_id}/move-requests"
    asked = await api.post(path, headers=_new(coach), json={"wish": wish, "version": look.json()["version"], "reasonKey": "weather"})
    assert asked.status_code == 201, asked.text[:300]
    change_id = asked.json()["card"]["changeId"]
    for phone, player, choice in ((maya, maya_player, "yes"), (sam, sam_player, "no")):
        seen = (await api.get(f"/v1/move-requests/{change_id}", headers=phone)).json()
        said = {"version": seen["version"], "answers": [{"playerId": player, "choice": choice}]}
        done = await api.post(f"/v1/move-requests/{change_id}/answers", headers=_new(phone), json=said)
        assert done.status_code == 200, done.text[:300]
        if choice == "yes":
            assert await _lines(api, maya, change_id) == ["You accepted. Waiting for others."]
    [mine] = await _lines(api, maya, change_id)
    assert mine.startswith("You accepted. The camp day is now ")
    [theirs] = await _lines(api, sam, change_id)
    assert theirs == "You declined. You’re off this camp day."


@pytest.mark.parametrize(("watch", "record"), [(0, 2500), (1500, 0), (0, 0)])
async def test_the_finished_row_is_there_even_when_the_server_was_too_busy_to_write_it_at_once(
    api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch, watch: int, record: int
) -> None:
    monkeypatch.setattr(todo_completion, "WATCH_BUDGET_MS", watch)
    monkeypatch.setattr(todo_completion, "RECORD_BUDGET_MS", record)
    await test_a_camp_day_isnt_moved_before_everybody_has_answered(api, database)
    left = await db.db.query("SELECT name FROM todo_pending_completions WHERE name = 'moves.answer'")
    assert left == [], "each family's stored answer became a row"
