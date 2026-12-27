import httpx

from app.core import db
from tests.api.test_v1_move_now_cards import _book, _world


async def test_a_child_taken_off_the_family_is_not_offered_for_an_invite(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, noah, leo, _, _, days = await _world(api)
    await _book(api, dave, days[0], [noah, leo])

    async def family() -> tuple[list[str], list[str]]:
        rows = (await api.get("/v1/threads", headers=coach)).json()["items"]
        [chat] = [t for t in rows if t["kind"] == "direct" and "Dave" in t["title"]]
        opened = (await api.get(f"/v1/threads/{chat['id']}/messages", headers=coach)).json()["thread"]
        return sorted(p["name"] for p in opened["people"]), sorted(c["name"] for c in opened["peer"]["children"])

    assert await family() == (["Leo Kim", "Noah Kim"], ["Leo Kim", "Noah Kim"])
    await db.db.query("UPDATE players SET removed_at = now() WHERE id = $1", [leo])
    assert await family() == (["Noah Kim"], ["Noah Kim"])
