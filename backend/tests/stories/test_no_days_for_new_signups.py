import httpx
import pytest

from app.core import db
from tests.api.people import refusal
from tests.stories.conftest import fresh_phone, keyed, onboard_player, signup
from tests.stories.test_day_move import _camp_with_regs

GONE = "Winter Junior Camp was cancelled. No days remain."


@pytest.mark.parametrize("whole", [False, True])
async def test_a_sign_up_after_the_last_day_was_cancelled_reads_why(api: httpx.AsyncClient, database: db.Db, whole: bool) -> None:
    coach, detail, _, _, _, _ = await _camp_with_regs(api)
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    ann = await onboard_player(api, await signup(api, fresh_phone(), "Ann Late"), "Ann Late")
    [me] = (await api.get("/v1/players", headers=ann)).json()["items"]
    paths = [f"/v1/host/events/{event_id}/cancel"] if whole else [f"/v1/host/events/{event_id}/days/{day['id']}/cancel" for day in detail["days"]]
    for path in paths:
        off = await api.post(path, headers=keyed(coach), json={"reason": "Rain"})
        assert off.is_success, off.text[:300]
    page = (await api.get(f"/v1/events/{event_id}", headers=ann)).json()
    late = await api.post(f"/v1/events/{event_id}/registrations", headers=keyed(ann), json={"optionId": option_id, "playerId": me["id"], "photoConsent": True})
    assert (page["closedReason"], page["viewer"]["message"]) == (GONE, GONE)
    assert refusal(late) == (403, "forbidden", "cancelled")
    assert late.json()["error"]["message"] == f"{GONE} Nothing was booked or charged."
    assert await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, me["id"]]) == []
