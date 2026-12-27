import re

import httpx
import pytest

from app.core import db
from tests.api.test_v1_move_now_cards import _book, _cards, _move, _tap_ok, _world
from tests.api.test_v1_todo_moves import _thread
from tests.api.test_v1_todo_movewords import _new
from tests.stories.test_day_move import _camp_with_regs, _no_swallowed_alias_failure  # noqa: F401


@pytest.mark.parametrize(("choice", "said"), [("accept", "You accepted. The camp day is now "), ("decline", "You declined. You’re off this camp day.")])
async def test_an_answered_camp_day_is_called_a_camp_day_under_done(api: httpx.AsyncClient, database: db.Db, choice: str, said: str) -> None:
    coach, camp, maya, _, sam, _ = await _camp_with_regs(api)
    path = f"/v1/host/events/{camp['event']['id']}/days/{camp['days'][0]['id']}"
    wish = {"startTime": "11:00", "endTime": "14:00"}
    look = await api.post(f"{path}/move-preview", headers=coach, json={"wish": wish})
    asked = await api.post(f"{path}/move-requests", headers=_new(coach), json={"wish": wish, "version": look.json()["version"], "reasonKey": "weather"})
    assert asked.status_code == 201, asked.text[:300]
    for phone, answer in ((sam, "yes"), (maya, "yes" if choice == "accept" else "no")):
        [item] = [i for i in (await _thread(api, phone))["open"] if i["kind"] == "move_request"]
        card = item["change"]
        ids = [{"playerId": p["playerId"], "choice": answer} for p in card["players"]]
        done = await api.post(f"/v1/move-requests/{card['changeId']}/answers", headers=_new(phone), json={"version": card["version"], "answers": ids})
        assert done.status_code == 200, done.text[:300]
    outcomes = [i["outcome"] for i in (await _thread(api, maya))["done"] if i["kind"] in ("move_request", "move_answer", "move_ok")]
    assert any((o or "").startswith(said) for o in outcomes), outcomes


async def test_the_details_of_a_moved_class_name_every_child_every_date_and_the_free_cancel(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, noah, leo, _, _, days = await _world(api)
    for day in days[:3]:
        await _book(api, dave, day, [noah, leo])
    await _move(api, coach, days[0], "18:00", "from_then_on")
    [item] = await _cards(api, dave)
    assert item["detail"].startswith("Alex moved Leo and Noah’s Junior Development. ")
    assert re.search(
        r"→ 6–7 PM\. Same change on \w{3} \d+(, 20\d\d)? and \w{3} \d+(, 20\d\d)?\. Leo and Noah keep the spots\."
        r" If the new time doesn’t work, cancelling is free until it starts\.$",
        item["detail"],
    ), item["detail"]
    await _tap_ok(api, dave, item)
    await _move(api, coach, days[0], "19:00")
    [again] = await _cards(api, dave)
    assert "Same change" not in again["detail"] and again["detail"].endswith("cancelling is free until it starts."), again["detail"]
