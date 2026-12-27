import httpx
import pytest

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.test_day_move import _camp_with_regs


async def _asked(api: httpx.AsyncClient) -> tuple[dict, str, str, str, dict, str, dict, str]:
    coach, detail, maya, maya_player, sam, sam_player = await _camp_with_regs(api)
    event_id, day_id = detail["event"]["id"], detail["days"][2]["id"]
    base = f"/v1/host/events/{event_id}/days/{day_id}"
    wish = {"startTime": "11:00"}
    seen = await api.post(f"{base}/move-preview", headers=coach, json={"wish": wish})
    made = await api.post(
        f"{base}/move-requests", headers=keyed(coach), json={"wish": wish, "version": seen.json()["version"], "reasonKey": "weather", "allowOverlap": True}
    )
    assert made.status_code == 201, made.text[:300]
    return coach, event_id, day_id, made.json()["card"]["changeId"], maya, maya_player, sam, sam_player


async def _yes(api: httpx.AsyncClient, change_id: str, phone: dict, player: str) -> httpx.Response:
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=phone)).json()
    return await api.post(
        f"/v1/move-requests/{change_id}/answers", headers=keyed(phone), json={"version": seen["version"], "answers": [{"playerId": player, "choice": "yes"}]}
    )


async def _now(change_id: str, day_id: str) -> tuple[str, str | None, str, int]:
    [change] = await db.db.query("SELECT state, end_reason FROM move_changes WHERE id = $1", [change_id])
    [date] = await db.db.query("SELECT state FROM move_dates WHERE change_id = $1", [change_id])
    [day] = await db.db.query("SELECT extract(hour from starts_at AT TIME ZONE 'America/Los_Angeles')::int AS h FROM event_days WHERE id = $1", [day_id])
    return change["state"], change["end_reason"], date["state"], day["h"]


@pytest.mark.parametrize("leaves", ["day", "camp"])
async def test_the_last_open_answer_for_a_camp_day_is_a_cancellation(api: httpx.AsyncClient, database: db.Db, leaves: str) -> None:
    _, event_id, day_id, change_id, maya, maya_player, sam, sam_player = await _asked(api)
    assert (await _yes(api, change_id, maya, maya_player)).status_code == 200
    before = await _now(change_id, day_id)
    if leaves == "day":
        gone = await api.post("/v1/registrations/days/cancel", headers=keyed(sam), json={"dayId": day_id, "playerIds": [sam_player]})
    else:
        [reg] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, sam_player])
        gone = await api.post(f"/v1/registrations/{reg['id']}/cancel", headers=keyed(sam), json={})
    assert gone.is_success, (gone.status_code, gone.text[:300])
    assert before == ("open", None, "open", 9)
    assert await _now(change_id, day_id) == ("applied", None, "moved", 11)


@pytest.mark.parametrize("cancelled", ["day", "camp"])
async def test_a_cancelled_camp_day_ends_its_open_request(api: httpx.AsyncClient, database: db.Db, cancelled: str) -> None:
    coach, event_id, day_id, change_id, maya, maya_player, _, _ = await _asked(api)
    url = f"/v1/host/events/{event_id}/days/{day_id}/cancel" if cancelled == "day" else f"/v1/host/events/{event_id}/cancel"
    off = await api.post(url, headers=keyed(coach), json={"reason": "Rain"})
    assert off.is_success, (off.status_code, off.text[:300])
    todo = await api.get("/v1/todo", headers=maya)
    late = await _yes(api, change_id, maya, maya_player)
    state = await _now(change_id, day_id)
    assert (state[0], state[3], late.status_code, change_id in todo.text) == ("ended", 9, 409, False), (state, late.text[:300], todo.status_code)


async def test_the_last_yes_never_moves_a_day_that_was_cancelled(api: httpx.AsyncClient, database: db.Db) -> None:
    _, _, day_id, change_id, maya, maya_player, sam, sam_player = await _asked(api)
    assert (await _yes(api, change_id, maya, maya_player)).status_code == 200
    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE id = $1", [day_id])
    late = await _yes(api, change_id, sam, sam_player)
    assert (late.status_code, late.json()["error"]["details"]["reason"]) == (409, "time_changed"), late.text[:300]
    assert (await _now(change_id, day_id))[3] == 9
