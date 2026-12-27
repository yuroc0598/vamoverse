import httpx

from app.core import db
from tests.api.test_v1_move_now_cards import _book, _cards, _move, _world
from tests.api.test_v1_todo_movewords import _new

ANSWERS = ["ok", "cant_make_it"]


async def _card(api: httpx.AsyncClient, phone: dict[str, str], change_id: str) -> dict:
    return (await api.get(f"/v1/move-requests/{change_id}", headers=phone)).json()


async def _allowed(api: httpx.AsyncClient, phone: dict[str, str], change_id: str) -> dict[str, list[str]]:
    return {p["name"].split()[0]: p["allowed"] for p in (await _card(api, phone, change_id))["players"]}


async def _too_late(api: httpx.AsyncClient, phone: dict[str, str], card: dict) -> None:
    ids = [p["playerId"] for p in card["players"]]
    for way in ("ok", "cant-make-it"):
        said = await api.post(f"/v1/move-requests/{card['changeId']}/{way}", headers=_new(phone), json={"version": card["version"], "playerIds": ids})
        assert said.status_code == 409, said.text[:300]
        assert said.json()["error"]["details"]["reason"] == "request_ended", said.text[:300]


async def test_the_answer_stays_as_long_as_one_date_is_on(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, noah, leo, _, _, days = await _world(api)
    for day in days[:2]:
        await _book(api, dave, day, [noah, leo])
    await _move(api, coach, days[0], "18:00", "from_then_on")
    [item] = await _cards(api, dave)
    change_id = item["change"]["changeId"]
    assert await _allowed(api, dave, change_id) == {"Noah": ANSWERS, "Leo": ANSWERS}
    [first] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [days[0], leo])
    [other] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [days[1], leo])
    for row in (first, other):
        off = await api.post(f"/v1/bookings/{row['id']}/cancel", headers=_new(dave), json={})
        assert off.is_success, off.text[:300]
    assert await _allowed(api, dave, change_id) == {"Noah": ANSWERS, "Leo": []}
    one = await api.post(f"/v1/coach/sessions/{days[0]}/cancel", headers=_new(coach), json={"reasonKey": "weather"})
    assert one.is_success, one.text[:300]
    assert await _allowed(api, dave, change_id) == {"Noah": ANSWERS, "Leo": []}
    two = await api.post(f"/v1/coach/sessions/{days[1]}/cancel", headers=_new(coach), json={"reasonKey": "weather"})
    assert two.is_success, two.text[:300]
    assert await _allowed(api, dave, change_id) == {"Noah": [], "Leo": []}
    await _too_late(api, dave, item["change"])


async def test_a_class_that_was_moved_again_or_has_started(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, noah, _, _, _, days = await _world(api)
    await _book(api, dave, days[0], [noah])
    await _move(api, coach, days[0], "18:00")
    [old] = await _cards(api, dave)
    await _move(api, coach, days[0], "19:00")
    [new] = await _cards(api, dave)
    assert await _allowed(api, dave, old["change"]["changeId"]) == {"Noah": []}
    assert await _allowed(api, dave, new["change"]["changeId"]) == {"Noah": ANSWERS}
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '1 hour', ends_at = now() + interval '30 minutes' WHERE id = $1", [days[0]])
    assert await _allowed(api, dave, new["change"]["changeId"]) == {"Noah": []}
