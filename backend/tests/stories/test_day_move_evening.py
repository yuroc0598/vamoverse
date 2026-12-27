import httpx
import pytest

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.test_day_move import _camp, _camp_with_regs, _coach


@pytest.mark.parametrize("asked", [False, True])
async def test_a_camp_day_moved_to_the_evening_keeps_its_date(api: httpx.AsyncClient, database: db.Db, asked: bool) -> None:
    people = []
    if asked:
        coach, detail, one, first, two, second = await _camp_with_regs(api)
        people = [(one, first), (two, second)]
    else:
        coach = await _coach(api)
        await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis", "takesCash": True})
        detail = await _camp(api, coach, "Winter Junior Camp", world.in_days(2), world.in_days(4))
    event_id, day = detail["event"]["id"], detail["days"][2]
    base = f"/v1/host/events/{event_id}/days/{day['id']}"
    wish = {"startTime": "17:00"}
    seen = await api.post(f"{base}/move-preview", headers=coach, json={"wish": wish})
    made = await api.post(
        f"{base}/move-requests", headers=keyed(coach), json={"wish": wish, "version": seen.json()["version"], "reasonKey": "weather", "allowOverlap": True}
    )
    assert made.is_success, made.text[:300]
    for phone, player in people:
        change = f"/v1/move-requests/{made.json()['card']['changeId']}"
        version = (await api.get(change, headers=phone)).json()["version"]
        yes = await api.post(f"{change}/answers", headers=keyed(phone), json={"version": version, "answers": [{"playerId": player, "choice": "yes"}]})
        assert yes.status_code == 200, yes.text[:300]
    page = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()
    assert page["days"][2]["startsAt"] > day["startsAt"]
    assert (page["days"][2]["date"], page["event"]["endDate"]) == (day["date"], detail["event"]["endDate"])
    assert day["date"] == detail["event"]["endDate"]
