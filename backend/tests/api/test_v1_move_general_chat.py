import httpx
import pytest

from app.core import db
from tests.api.test_v1_move_now_cards import _book, _world
from tests.api.test_v1_todo_movewords import _new


async def _where(change_id: str) -> list[tuple[str, bool]]:
    rows = await db.db.query(
        "SELECT DISTINCT c.kind, c.session_id IS NOT NULL AS dated, c.id FROM messages m JOIN conversations c ON c.id = m.conversation_id"
        " WHERE m.update_kind = 'change_request' AND m.subject_id = $1",
        [change_id],
    )
    return sorted((row["kind"], row["dated"]) for row in rows)


@pytest.mark.parametrize("how", ["move-now", "move-requests"])
@pytest.mark.parametrize("scope", ["one", "from_then_on"])
async def test_several_dates_are_news_for_the_general_chat(api: httpx.AsyncClient, database: db.Db, how: str, scope: str) -> None:
    coach, dave, noah, _, amy, chloe, days = await _world(api)
    [offering] = await db.db.query("SELECT offering_id AS id FROM sessions WHERE id = $1", [days[0]])
    await db.db.query("UPDATE offerings SET chat_mode = 'dates' WHERE id = $1", [offering["id"]])
    for day in days[:3]:
        await _book(api, dave, day, [noah])
    await _book(api, amy, days[2], [chloe])
    wish = {"sessionId": days[0], "startTime": "18:00", "scope": scope}
    look = await api.post("/v1/coach/move-preview", headers=coach, json={"wish": wish})
    done = await api.post(f"/v1/coach/{how}", headers=_new(coach), json={"wish": wish, "version": look.json()["version"], "reasonKey": "weather"})
    assert done.is_success, done.text[:300]
    places = [place for place in await _where(done.json()["card"]["changeId"]) if place[0] == "offering"]
    assert places == [("offering", scope == "one")]
    if scope == "from_then_on":
        chats = (await api.get("/v1/threads", headers=amy)).json()["items"]
        lines = [
            m["body"] for t in chats if t["kind"] == "offering" for m in (await api.get(f"/v1/threads/{t['id']}/messages", headers=amy)).json()["messages"]
        ]
        assert any("and make the same change on" in line for line in lines), lines
