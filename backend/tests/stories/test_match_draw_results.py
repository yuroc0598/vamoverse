import httpx

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.people import card_coach
from tests.stories.test_match_pairing import _enter, _match


async def _draw(api: httpx.AsyncClient, coach_headers: dict[str, str], event_id: str, option_id: str) -> list[dict]:
    made = await api.post(f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "single_elimination", "seeding": "random"})
    assert made.is_success, made.text[:300]
    view = await api.get(f"/v1/events/{event_id}/options/{option_id}/draw", headers=coach_headers)
    assert view.is_success, view.text[:300]
    return [m for r in view.json()["rounds"] for m in r["matches"]]


async def test_taken_back_result_clears_the_next_match_entry(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers, "singles", "Open singles")
    for i in range(1, 5):
        await _enter(api, event_id, option_id, f"P{i} Player")
    matches = await _draw(api, coach_headers, event_id, option_id)
    semi = next(m for m in matches if m["round"] == 1 and m["status"] == "pending")
    final = next(m for m in matches if m["round"] == 2)
    done = await api.put(
        f"/v1/host/matches/{semi['id']}/result",
        headers=keyed(coach_headers),
        json={"outcome": "completed", "winner": "a", "sets": [{"a": 6, "b": 4}]},
    )
    assert done.is_success, done.text[:300]
    [row] = await database.query("SELECT entry_a, entry_b FROM event_matches WHERE id = $1", [final["id"]])
    assert row["entry_a"] and not row["entry_b"]
    cleared = await api.delete(f"/v1/host/matches/{semi['id']}/result", headers=keyed(coach_headers))
    assert cleared.is_success, cleared.text[:300]
    [row] = await database.query("SELECT entry_a, entry_b, status FROM event_matches WHERE id = $1", [final["id"]])
    assert row["entry_a"] is None and row["entry_b"] is None
    [row] = await database.query("SELECT status, outcome FROM event_matches WHERE id = $1", [semi["id"]])
    assert row["outcome"] is None


async def test_withdrawn_finalist_hands_the_final_over(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers, "singles", "Open singles")
    regs = [await _enter(api, event_id, option_id, f"Q{i} Player") for i in range(1, 5)]
    matches = await _draw(api, coach_headers, event_id, option_id)
    semis = [m for m in matches if m["round"] == 1]
    final = next(m for m in matches if m["round"] == 2)
    first = await api.put(
        f"/v1/host/matches/{semis[0]['id']}/result",
        headers=keyed(coach_headers),
        json={"outcome": "completed", "winner": "a", "sets": [{"a": 6, "b": 4}]},
    )
    assert first.is_success, first.text[:300]
    [gone] = await database.query("SELECT entry_a FROM event_matches WHERE id = $1", [final["id"]])
    [reg] = await database.query("SELECT id FROM event_registrations WHERE id = ANY($1)", [gone["entry_a"].split("+")])
    left = await api.post(f"/v1/host/registrations/{reg['id']}/withdraw", headers=keyed(coach_headers), json={"reason": "hurt"})
    assert left.is_success, left.text[:300]
    second = await api.put(
        f"/v1/host/matches/{semis[1]['id']}/result",
        headers=keyed(coach_headers),
        json={"outcome": "completed", "winner": "a", "sets": [{"a": 6, "b": 3}]},
    )
    assert second.is_success, second.text[:300]
    [row] = await database.query("SELECT status, outcome FROM event_matches WHERE id = $1", [final["id"]])
    assert (row["status"], row["outcome"]) == ("completed", "walkover")
    _ = regs


async def test_bye_moves_its_player_to_the_next_round(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers, "singles", "Open singles")
    for i in range(1, 4):
        await _enter(api, event_id, option_id, f"R{i} Player")
    made = await api.post(f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "single_elimination", "seeding": "random"})
    assert made.is_success, made.text[:300]
    rows = await database.query("SELECT round, status, outcome, entry_a, entry_b FROM event_matches WHERE option_id = $1 ORDER BY round, position", [option_id])
    bye = next(r for r in rows if r["round"] == 1 and (r["entry_a"] == "bye") != (r["entry_b"] == "bye"))
    assert (bye["status"], bye["outcome"]) == ("completed", "bye")
    [final] = [r for r in rows if r["round"] == 2]
    assert (final["entry_a"] or final["entry_b"]) and "bye" not in (final["entry_a"] or "", final["entry_b"] or "")


async def test_both_winners_reach_a_pending_final(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers, "singles", "Open singles")
    for i in range(1, 5):
        await _enter(api, event_id, option_id, f"S{i} Player")
    matches = await _draw(api, coach_headers, event_id, option_id)
    semis = [m for m in matches if m["round"] == 1]
    final = next(m for m in matches if m["round"] == 2)
    for semi in semis:
        done = await api.put(
            f"/v1/host/matches/{semi['id']}/result",
            headers=keyed(coach_headers),
            json={"outcome": "completed", "winner": "a", "sets": [{"a": 6, "b": 4}]},
        )
        assert done.is_success, done.text[:300]
    [row] = await database.query("SELECT status, outcome, entry_a, entry_b FROM event_matches WHERE id = $1", [final["id"]])
    assert (row["status"], row["outcome"]) == ("pending", None)
    assert row["entry_a"] and row["entry_b"]
