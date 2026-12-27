import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_todo_moves import _new
from tests.stories.test_fee_cardpay import _camp, _coach, _family, _order_signup
from tests.stories.test_pay_after_the_lesson import _booked


async def _chat_of(api: httpx.AsyncClient, kind: str) -> tuple[dict, dict, str]:
    if kind == "event":
        coach = await _coach(api)
        family, noah_id, leo_id = await _family(api)
        event_id, option_id = await _camp(api, coach, 5, 8)
        await _order_signup(api, family, event_id, option_id, noah_id, leo_id)
    else:
        coach, family, _, _ = await _booked(api)
    [thread] = [t["id"] for t in (await api.get("/v1/threads", headers=family)).json()["items"] if t["kind"] == kind]
    return coach, family, thread


@pytest.mark.parametrize("kind", ["direct", "offering", "event"])
async def test_a_reaction_stays_and_goes_in_every_chat(api: httpx.AsyncClient, database: db.Db, kind: str) -> None:
    coach, family, thread = await _chat_of(api, kind)
    said = await api.post(f"/v1/threads/{thread}/messages", headers=_new(coach), json={"body": "See you there"})
    path = f"/v1/threads/{thread}/messages/{said.json()['id']}/reaction"
    for count, who in enumerate((coach, family), 1):
        put = await api.put(path, headers=_new(who), json={"emoji": "👍"})
        assert put.is_success, put.text
        assert put.json()["reactions"] == [{"emoji": "👍", "count": count, "mine": True}]
    for count, who in ((1, coach), (0, family)):
        off = await api.delete(path, headers=_new(who))
        assert off.is_success, off.text
        assert [r["count"] for r in off.json()["reactions"]] == ([1] if count else [])
    [seen] = [m for m in (await api.get(f"/v1/threads/{thread}/messages", headers=family)).json()["messages"] if m["id"] == said.json()["id"]]
    assert seen["reactions"] == []


async def test_a_family_whose_lesson_was_cancelled_is_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, family, _, [booking_id] = await _booked(api)
    [thread] = [t["id"] for t in (await api.get("/v1/threads", headers=family)).json()["items"] if t["kind"] == "offering"]
    said = await api.post(f"/v1/threads/{thread}/messages", headers=_new(coach), json={"body": "See you there"})
    path = f"/v1/threads/{thread}/messages/{said.json()['id']}/reaction"
    assert (await api.put(path, headers=_new(family), json={"emoji": "👍"})).is_success
    assert (await api.post(f"/v1/bookings/{booking_id}/cancel", headers=_new(family), json={"reasonKey": "sick"})).is_success
    for answer in (await api.put(path, headers=_new(family), json={"emoji": "❤️"}), await api.delete(path, headers=_new(family))):
        assert answer.status_code in (403, 404), answer.text
    assert (await api.put(path, headers=_new(coach), json={"emoji": "👍"})).is_success


@pytest.mark.parametrize("kind", ["offering", "event"])
async def test_nobody_else_reacts(api: httpx.AsyncClient, database: db.Db, kind: str) -> None:
    coach, _, thread = await _chat_of(api, kind)
    said = await api.post(f"/v1/threads/{thread}/messages", headers=_new(coach), json={"body": "See you there"})
    stranger = await on_the_phone(await world.player("Frank Foreign"))
    refused = await api.put(f"/v1/threads/{thread}/messages/{said.json()['id']}/reaction", headers=_new(stranger), json={"emoji": "👍"})
    assert refused.status_code == 404
    assert await db.db.query("SELECT 1 FROM message_reactions") == []
