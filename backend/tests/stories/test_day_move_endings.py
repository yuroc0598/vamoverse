import httpx

from app.core import db
from tests.api.test_v1_move_card_endings import ANSWERS, _allowed, _card, _too_late
from tests.api.test_v1_todo_movewords import _new
from tests.stories.test_day_move import _camp_with_regs, _no_swallowed_alias_failure  # noqa: F401


async def _day(api: httpx.AsyncClient, coach: dict[str, str], event_id: str, day_id: str, start: str, end: str) -> str:
    wish = {"startTime": start, "endTime": end}
    look = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/move-preview", headers=coach, json={"wish": wish})
    done = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/move-now",
        headers=_new(coach),
        json={"wish": wish, "version": look.json()["version"], "reasonKey": "weather"},
    )
    assert done.status_code == 201, done.text[:300]
    return done.json()["card"]["changeId"]


async def test_a_camp_day_that_was_moved_and_then_cancelled_has_nothing_to_confirm(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, camp, maya, _, _, _ = await _camp_with_regs(api)
    event_id, day_id = camp["event"]["id"], camp["days"][0]["id"]
    change_id = await _day(api, coach, event_id, day_id, "11:00", "14:00")
    before = await _card(api, maya, change_id)
    assert await _allowed(api, maya, change_id) == {"Maya": ANSWERS}
    gone = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/cancel", headers=_new(coach), json={"reasonKey": "weather"})
    assert gone.is_success, gone.text[:300]
    assert await _allowed(api, maya, change_id) == {"Maya": []}
    await _too_late(api, maya, before)


async def test_a_camp_day_that_was_moved_twice_is_confirmed_on_the_newer_card(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, camp, maya, _, _, _ = await _camp_with_regs(api)
    event_id, day_id = camp["event"]["id"], camp["days"][0]["id"]
    first = await _day(api, coach, event_id, day_id, "11:00", "14:00")
    second = await _day(api, coach, event_id, day_id, "12:00", "15:00")
    assert await _allowed(api, maya, first) == {"Maya": []}
    assert await _allowed(api, maya, second) == {"Maya": ANSWERS}
