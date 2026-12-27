from zoneinfo import ZoneInfo

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.conftest import keyed
from tests.stories.test_move_requests import _ask, _calendar, _preview, _solo


async def _player_asks(api: httpx.AsyncClient, if_declined: str = "keep") -> tuple[dict[str, str], dict[str, str], str, str, str, dict]:
    _, coach, _, mine, session_id, player_id, booking_id, _ = await _solo(api)
    targets = (await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=mine)).json()
    asked = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=keyed(mine),
        json={"version": targets["version"], "time": targets["times"][0]["ref"], "reasonKey": "work_school", "ifDeclined": if_declined},
    )
    assert asked.status_code == 201, asked.text[:300]
    return coach, mine, session_id, player_id, booking_id, asked.json()


async def _starts(session_id: str) -> tuple[object, str]:
    [row] = await db.db.query(
        "SELECT s.starts_at AS at, b.status FROM sessions s JOIN bookings b ON b.session_id = s.id WHERE s.id = $1 AND b.status <> 'expired'", [session_id]
    )
    return row["at"], row["status"]


async def test_whoever_asked_cannot_answer_for_the_coach(api: httpx.AsyncClient) -> None:
    coach, mine, session_id, player_id, booking_id, card = await _player_asks(api, "cancel")
    before = await _starts(session_id)
    change_id = card["changeId"]
    assert card["allowed"] == [] and [p["allowed"] for p in card["players"]] == [[]]
    for choice in ("yes", "no"):
        answered = await api.post(
            f"/v1/move-requests/{change_id}/answers",
            headers=keyed(mine),
            json={"version": card["version"], "answers": [{"playerId": player_id, "choice": choice}]},
        )
        assert refusal(answered) == (403, "forbidden", "own_request")
    for way in ("accept-change", "decline-change"):
        answered = await api.post(f"/v1/bookings/{booking_id}/{way}", headers=keyed(mine))
        assert refusal(answered) == (403, "forbidden", "own_request")
    assert await _starts(session_id) == before
    [change] = await db.db.query("SELECT state, coach_answer FROM move_changes WHERE id = $1", [change_id])
    assert (change["state"], change["coach_answer"]) == ("open", None)
    seen = (await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach)).json()
    assert seen["allowed"] == ["answer"]
    yes = await api.post(f"/v1/coach/move-requests/{change_id}/answer", headers=keyed(coach), json={"version": seen["version"], "choice": "yes"})
    assert yes.status_code == 200, yes.text[:300]
    assert (await _starts(session_id))[0] != before[0]


async def test_only_the_coach_gets_the_players_request_in_to_do(api: httpx.AsyncClient) -> None:
    coach, mine, session_id, _, _, card = await _player_asks(api)
    own = (await api.get("/v1/todo/thread", headers=mine)).json()["open"]
    assert [i["id"] for i in own if card["changeId"] in i["id"]] == []
    coachs = (await api.get("/v1/todo/thread", headers=coach)).json()["open"]
    assert [i["id"] for i in coachs if card["changeId"] in i["id"]] == [f"move_ask:{card['changeId']}"]
    [at] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    day = at["starts_at"].astimezone(ZoneInfo("America/Los_Angeles")).strftime("%Y-%m-%d")
    [own_move] = [i["pendingMove"] for i in await _calendar(api, mine, day) if (i.get("pendingMove") or {}).get("which") == "current"]
    assert (own_move["yourTurn"], own_move["waitingFor"]) == (False, "Alex")
    [coach_move] = [i["pendingMove"] for i in await _calendar(api, coach, day) if (i.get("pendingMove") or {}).get("which") == "current"]
    assert coach_move["yourTurn"] is True


async def test_the_coach_cannot_answer_an_own_request(api: httpx.AsyncClient) -> None:
    _, coach, _, mine, session_id, player_id, _, _ = await _solo(api)
    before = await _starts(session_id)
    asked = await _ask(api, coach, session_id, await _preview(api, coach, session_id), ifDeclined="keep")
    assert asked.status_code == 201, asked.text[:300]
    card = asked.json()["card"]
    assert "answer" not in card["allowed"]
    own = await api.post(f"/v1/coach/move-requests/{card['changeId']}/answer", headers=keyed(coach), json={"version": card["version"], "choice": "yes"})
    assert refusal(own)[2] == "nothing_to_answer"
    assert await _starts(session_id) == before
    seen = (await api.get(f"/v1/move-requests/{card['changeId']}", headers=mine)).json()
    assert seen["allowed"] == ["answer"]
    yes = await api.post(
        f"/v1/move-requests/{card['changeId']}/answers",
        headers=keyed(mine),
        json={"version": seen["version"], "answers": [{"playerId": player_id, "choice": "yes"}]},
    )
    assert yes.status_code == 200, yes.text[:300]
    assert (await _starts(session_id))[0] != before[0]


async def test_a_stranger_learns_nothing_from_a_request(api: httpx.AsyncClient) -> None:
    _, coach, _, _, session_id, player_id, _, _ = await _solo(api)
    asked = await _ask(api, coach, session_id, await _preview(api, coach, session_id), ifDeclined="keep")
    change_id = asked.json()["card"]["changeId"]
    stranger = await on_the_phone(await world.player("Eve Stranger"))
    for version in ("1.x.y", asked.json()["card"]["version"]):
        tried = await api.post(
            f"/v1/move-requests/{change_id}/answers",
            headers=keyed(stranger),
            json={"version": version, "answers": [{"playerId": player_id, "choice": "yes"}]},
        )
        assert refusal(tried)[:2] == (404, "not_found"), tried.text[:300]
        assert "Alex" not in tried.text and "dates" not in tried.text
