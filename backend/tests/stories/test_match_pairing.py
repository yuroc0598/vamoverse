import re
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.stories import people as _people
from tests.stories.conftest import fresh_phone, keyed, onboard_player, signup
from tests.stories.people import card_coach


async def _match(api: httpx.AsyncClient, coach_headers: dict[str, str], format: str = "doubles", label: str = "Open doubles") -> tuple[str, str]:
    start = world.in_days(14)
    end = world.in_days(15)
    made = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "match",
            "locationName": "Central Park Courts",
            "title": "Fall Open",
            "audience": "adults",
            "capacity": 300,
            "schedule": {"startDate": start, "endDate": end, "startTime": "08:00", "endTime": "18:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": label, "priceCents": 0, "capacity": 16, "division": {"format": format, "gender": "open"}}],
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"][0]["id"]
    return event_id, option_id


async def _enter(api: httpx.AsyncClient, event_id: str, option_id: str, name: str, **extra) -> tuple[dict[str, str], str, str]:
    headers = await onboard_player(api, await signup(api, fresh_phone(), name), name)
    players = (await api.get("/v1/players", headers=headers)).json()["items"]
    player_id = next(p["id"] for p in players if p["guardianUserId"] is None)
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(headers),
        json={"optionId": option_id, "playerId": player_id, "photoConsent": True, **extra},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    return headers, player_id, placed.json()["registration"]["id"]


async def test_partner_link_pairs_and_unpaired_blocks_draw(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers)
    ann_headers, _, ann_reg = await _enter(api, event_id, option_id, "Ann Player")
    detail = (await api.get(f"/v1/registrations/{ann_reg}", headers=ann_headers)).json()
    code = re.search(r"partner=([A-Za-z0-9_-]{8})$", detail["partnerLink"]).group(1)

    _bea_headers, _, bea_reg = await _enter(api, event_id, option_id, "Bea Player", partner={"inviteCode": code})
    pair = await database.query("SELECT partner_registration_id FROM event_registrations WHERE id IN ($1, $2)", [ann_reg, bea_reg])
    assert sorted(r["partner_registration_id"] or "" for r in pair) == sorted([ann_reg, bea_reg])

    cat_headers, _, cat_reg = await _enter(api, event_id, option_id, "Cat Player")
    cat_detail = (await api.get(f"/v1/registrations/{cat_reg}", headers=cat_headers)).json()
    cat_code = re.search(r"partner=([A-Za-z0-9_-]{8})$", cat_detail["partnerLink"]).group(1)
    _, _, dan_reg = await _enter(api, event_id, option_id, "Dan Player", partner={"inviteCode": cat_code})
    _, _, _eli_reg = await _enter(api, event_id, option_id, "Eli Player")

    blocked = await api.post(
        f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "single_elimination", "seeding": "random"}
    )
    assert (blocked.status_code, blocked.json()["error"]["details"]["reason"]) == (409, "unpaired_entries")
    _ = dan_reg

    unpaired = await api.post(f"/v1/host/registrations/{bea_reg}/unpair", headers=keyed(coach_headers), json={})
    assert unpaired.status_code in (200, 204), unpaired.text[:200]
    repaired = await api.post(f"/v1/host/registrations/{bea_reg}/pair", headers=keyed(coach_headers), json={"partnerRegistrationId": ann_reg})
    assert repaired.status_code in (200, 204), repaired.text[:200]
    [row] = await database.query("SELECT partner_registration_id FROM event_registrations WHERE id = $1", [bea_reg])
    assert row["partner_registration_id"] == ann_reg


async def test_bad_scores_are_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers, "singles", "Open singles")
    regs = [await _enter(api, event_id, option_id, f"P{i} Player") for i in range(1, 5)]
    made = await api.post(f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "single_elimination", "seeding": "random"})
    assert made.is_success, made.text[:200]
    matches = (await api.get(f"/v1/events/{event_id}/options/{option_id}/draw", headers=coach_headers)).json()["rounds"][0]["matches"]
    match = next(m for m in matches if m["status"] == "pending")

    async def refused(body: dict) -> None:
        answer = await api.put(f"/v1/host/matches/{match['id']}/result", headers=keyed(coach_headers), json=body)
        assert (answer.status_code, answer.json()["error"]["details"]["reason"]) == (400, "score_invalid"), answer.text[:200]

    await refused({"outcome": "completed", "winner": "a", "sets": []})
    await refused({"outcome": "completed", "winner": "a", "sets": [{"a": 6, "b": 6}]})
    await refused({"outcome": "completed", "winner": "a", "sets": [{"a": 4, "b": 6}]})
    done = await api.put(
        f"/v1/host/matches/{match['id']}/result", headers=keyed(coach_headers), json={"outcome": "completed", "winner": "a", "sets": [{"a": 6, "b": 4}]}
    )
    assert done.is_success, done.text[:200]
    _ = regs


async def test_waitlisted_partner_pairs_on_promotion(api: httpx.AsyncClient, database: db.Db) -> None:

    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers)
    await database.query("UPDATE event_options SET capacity = 2 WHERE id = $1", [option_id])
    ann_headers, _, ann_reg = await _enter(api, event_id, option_id, "Ann Player")
    cat_headers, _, cat_reg = await _enter(api, event_id, option_id, "Cat Player", partner={"lookingForPartner": True})
    code = re.search(r"partner=([A-Za-z0-9_-]{8})$", (await api.get(f"/v1/registrations/{ann_reg}", headers=ann_headers)).json()["partnerLink"]).group(1)
    bea_headers, _, bea_reg = await _enter(api, event_id, option_id, "Bea Player", partner={"inviteCode": code})
    placed = (await api.get(f"/v1/registrations/{bea_reg}", headers=bea_headers)).json()
    assert placed["registration"]["status"] == "waitlisted"
    left = await api.post(f"/v1/registrations/{cat_reg}/cancel", headers=keyed(cat_headers), json={})
    assert left.is_success, left.text[:200]
    mine = (await api.get(f"/v1/registrations/{bea_reg}", headers=bea_headers)).json()
    assert mine["registration"]["status"] == "confirmed"
    assert mine["partnerName"] is not None


async def test_taken_partner_leaves_pairing_to_the_host(api: httpx.AsyncClient, database: db.Db) -> None:

    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers)
    await database.query("UPDATE event_options SET capacity = 2 WHERE id = $1", [option_id])
    ann_headers, _, ann_reg = await _enter(api, event_id, option_id, "Ann Player")
    _, _, cat_reg = await _enter(api, event_id, option_id, "Cat Player")
    code = re.search(r"partner=([A-Za-z0-9_-]{8})$", (await api.get(f"/v1/registrations/{ann_reg}", headers=ann_headers)).json()["partnerLink"]).group(1)
    bea_headers, _, bea_reg = await _enter(api, event_id, option_id, "Bea Player", partner={"inviteCode": code})
    assert (await api.get(f"/v1/registrations/{bea_reg}", headers=bea_headers)).json()["registration"]["status"] == "waitlisted"
    paired = await api.post(f"/v1/host/registrations/{ann_reg}/pair", headers=keyed(coach_headers), json={"partnerRegistrationId": cat_reg})
    assert paired.status_code in (200, 204), paired.text[:200]
    await database.query("UPDATE event_options SET capacity = 4 WHERE id = $1", [option_id])
    dan_headers, _, dan_reg = await _enter(api, event_id, option_id, "Dan Player")
    left = await api.post(f"/v1/registrations/{dan_reg}/cancel", headers=keyed(dan_headers), json={})
    assert left.is_success, left.text[:200]
    mine = (await api.get(f"/v1/registrations/{bea_reg}", headers=bea_headers)).json()
    assert mine["registration"]["status"] == "confirmed"
    assert mine["partnerName"] is None and isinstance(mine["partnerLink"], str)


async def test_draw_guards(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers, "singles", "Open singles")
    regs = [await _enter(api, event_id, option_id, f"Q{i} Player") for i in range(1, 5)]
    made = await api.post(f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "single_elimination", "seeding": "random"})
    assert made.status_code == 201, made.text[:200]
    view = (await api.get(f"/v1/events/{event_id}/options/{option_id}/draw", headers=coach_headers)).json()
    keys = [entry["key"] for entry in view["entries"]]
    assert len(keys) == 4
    bad_seeds = await api.put(f"/v1/host/event-options/{option_id}/draw/seeds", headers=keyed(coach_headers), json={"order": keys[:3]})
    assert (bad_seeds.status_code, bad_seeds.json()["error"]["details"]["reason"]) == (400, "seeds_invalid")
    rounds = view["rounds"]
    final = next(m for r in rounds if r["round"] == len(rounds) for m in r["matches"])
    early = await api.put(
        f"/v1/host/matches/{final['id']}/result", headers=keyed(coach_headers), json={"outcome": "completed", "winner": "a", "sets": [{"a": 6, "b": 4}]}
    )
    assert (early.status_code, early.json()["error"]["details"]["reason"]) == (409, "match_not_ready")
    published = await api.post(f"/v1/host/event-options/{option_id}/draw/publish", headers=keyed(coach_headers), json={})
    assert published.is_success, published.text[:200]
    regen = await api.post(f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "single_elimination", "seeding": "random"})
    assert (regen.status_code, regen.json()["error"]["details"]["reason"]) == (409, "draw_published")
    reseeds = await api.put(f"/v1/host/event-options/{option_id}/draw/seeds", headers=keyed(coach_headers), json={"order": keys})
    assert (reseeds.status_code, reseeds.json()["error"]["details"]["reason"]) == (409, "draw_published")
    _ = regs


async def test_draw_result_chain(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers, "singles", "Open singles")
    regs = [await _enter(api, event_id, option_id, f"R{i} Player") for i in range(1, 5)]
    made = await api.post(f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "single_elimination", "seeding": "random"})
    assert made.status_code == 201, made.text[:200]

    async def _rounds() -> list:
        view = (await api.get(f"/v1/events/{event_id}/options/{option_id}/draw", headers=coach_headers)).json()
        return view["rounds"]

    async def _record(match_id: str) -> httpx.Response:
        return await api.put(
            f"/v1/host/matches/{match_id}/result", headers=keyed(coach_headers), json={"outcome": "completed", "winner": "a", "sets": [{"a": 6, "b": 4}]}
        )

    async def _clear(match_id: str) -> httpx.Response:
        return await api.delete(f"/v1/host/matches/{match_id}/result", headers=keyed(coach_headers))

    rounds = await _rounds()
    semis = list(rounds[0]["matches"])
    assert len(semis) == 2
    for semi in semis:
        done = await _record(semi["id"])
        assert done.is_success, done.text[:200]
    [final] = [m for r in await _rounds() if r["round"] == len(rounds) for m in r["matches"]]
    assert final["a"] is not None and final["b"] is not None
    won = await _record(final["id"])
    assert won.is_success, won.text[:200]
    replay = await _record(semis[0]["id"])
    assert (replay.status_code, replay.json()["error"]["details"]["reason"]) == (409, "next_match_played")
    stuck = await _clear(semis[0]["id"])
    assert (stuck.status_code, stuck.json()["error"]["details"]["reason"]) == (409, "next_match_played")
    cleared = await _clear(final["id"])
    assert cleared.is_success, cleared.text[:200]
    reopened = await _clear(semis[0]["id"])
    assert reopened.is_success, reopened.text[:200]
    [final_after] = [m for r in await _rounds() if r["round"] == len(rounds) for m in r["matches"]]
    assert final_after["a"] is None or final_after["b"] is None
    _ = regs


async def test_seeded_cancel_walks_over(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers, "singles", "Open singles")
    regs = [await _enter(api, event_id, option_id, f"S{i} Player") for i in range(1, 5)]
    made = await api.post(f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "single_elimination", "seeding": "random"})
    assert made.status_code == 201, made.text[:200]
    view = (await api.get(f"/v1/events/{event_id}/options/{option_id}/draw", headers=coach_headers)).json()
    keys = [entry["key"] for entry in view["entries"]]
    seeded = await api.put(f"/v1/host/event-options/{option_id}/draw/seeds", headers=keyed(coach_headers), json={"order": keys})
    assert seeded.is_success, seeded.text[:200]
    first_headers, _, first_reg = regs[0]
    left = await api.post(f"/v1/registrations/{first_reg}/cancel", headers=keyed(first_headers), json={})
    assert left.is_success, left.text[:200]
    after = (await api.get(f"/v1/events/{event_id}/options/{option_id}/draw", headers=coach_headers)).json()
    walked = [m for r in after["rounds"] for m in r["matches"] if m.get("outcome") == "walkover"]
    assert len(walked) == 1
    _ = database


async def test_draft_draw_hidden_and_bye_shown(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers, "singles", "Open singles")
    fams = [await _enter(api, event_id, option_id, f"T{i} Player") for i in range(1, 4)]
    made = await api.post(f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "single_elimination", "seeding": "random"})
    assert made.status_code == 201, made.text[:200]
    hidden = await api.get(f"/v1/events/{event_id}/options/{option_id}/draw", headers=fams[0][0])
    assert hidden.status_code == 404
    published = await api.post(f"/v1/host/event-options/{option_id}/draw/publish", headers=keyed(coach_headers), json={})
    assert published.is_success, published.text[:200]
    shown = await api.get(f"/v1/events/{event_id}/options/{option_id}/draw", headers=fams[0][0])
    assert shown.status_code == 200
    byes = [m for r in shown.json()["rounds"] for m in r["matches"] if (m.get("a") or {}).get("key") == "bye" or (m.get("b") or {}).get("key") == "bye"]
    assert len(byes) >= 1
    pub = await api.get(f"/v1/events/{event_id}", headers=fams[0][0])
    assert pub.status_code == 200, pub.text[:200]
    assert pub.json()["partnerInvite"] is None
    bogus_link = await api.get(f"/v1/events/{event_id}", headers=fams[0][0], params={"partner": "bogusbogus"})
    assert bogus_link.status_code == 200, bogus_link.text[:200]
    assert bogus_link.json()["partnerInvite"] is None
    auto = [m for m in byes if m.get("outcome") == "bye" and m.get("status") == "completed"]
    assert len(auto) >= 1
    _ = database


async def test_draw_waits_for_paying_entries(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    start = world.in_days(14)
    end = world.in_days(15)
    made_event = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "match",
            "locationName": "Central Park Courts",
            "title": "Pay Open",
            "audience": "adults",
            "capacity": 300,
            "schedule": {"startDate": start, "endDate": end, "startTime": "08:00", "endTime": "18:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["card"],
            "options": [{"label": "Singles", "priceCents": 2000, "capacity": 16, "division": {"format": "singles", "gender": "open"}}],
        },
    )
    assert made_event.status_code in (200, 201), made_event.text[:300]
    event_id = made_event.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"][0]["id"]
    regs = [await _enter(api, event_id, option_id, f"W{i} Player") for i in range(1, 4)]
    headers, _, reg_id = regs[0]
    checkout = await api.post(f"/v1/registrations/{reg_id}/checkout", headers=keyed(headers), json={})
    assert checkout.status_code == 200, checkout.text[:200]
    [status] = await database.query("SELECT status FROM event_registrations WHERE id = $1", [reg_id])
    assert status["status"] in ("held", "offered")
    blocked = await api.post(
        f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "single_elimination", "seeding": "random"}
    )
    assert (blocked.status_code, blocked.json()["error"]["details"]["reason"]) == (409, "entries_paying")
    _ = database


async def test_dashboard_next_match(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers, "singles", "Open singles")
    headers, _, reg_id = await _enter(api, event_id, option_id, "Nina Player")
    for i in range(2, 5):
        await _enter(api, event_id, option_id, f"Nina Foe {i}")
    mine = await api.get("/v1/registrations", headers=headers)
    assert mine.status_code == 200
    assert mine.json()["items"][0]["nextMatch"] is None
    made = await api.post(f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "single_elimination", "seeding": "random"})
    assert made.status_code == 201, made.text[:200]
    draft_mine = await api.get("/v1/registrations", headers=headers)
    assert draft_mine.status_code == 200
    assert draft_mine.json()["items"][0]["nextMatch"] is None
    published = await api.post(f"/v1/host/event-options/{option_id}/draw/publish", headers=keyed(coach_headers), json={})
    assert published.is_success, published.text[:200]
    live = await api.get("/v1/registrations", headers=headers)
    assert live.status_code == 200
    assert live.json()["items"][0]["nextMatch"] is not None
    _ = reg_id


async def test_draw_cascade_and_walkover_entry(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers, "singles", "Open singles")
    regs = [await _enter(api, event_id, option_id, f"C{i} Player") for i in range(1, 5)]
    names = {}
    for headers, _, reg_id in regs:
        [row] = await database.query("SELECT player_name AS n FROM event_registrations WHERE id = $1", [reg_id])
        names[row["n"]] = (headers, reg_id)
    made = await api.post(f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "single_elimination", "seeding": "random"})
    assert made.status_code == 201, made.text[:200]
    published = await api.post(f"/v1/host/event-options/{option_id}/draw/publish", headers=keyed(coach_headers), json={})
    assert published.is_success, published.text[:200]

    async def _rounds() -> list:
        view = (await api.get(f"/v1/events/{event_id}/options/{option_id}/draw", headers=coach_headers)).json()
        return view["rounds"]

    rounds = await _rounds()
    semis = list(rounds[0]["matches"])
    [final] = [m for r in rounds if r["round"] == len(rounds) for m in r["matches"]]
    sched = await api.put(
        f"/v1/host/matches/{final['id']}/schedule", headers=keyed(coach_headers), json={"startsAt": "2026-09-01T10:00:00Z", "courtLabel": "Court 3"}
    )
    assert sched.status_code == 204, sched.text[:200]
    first = await api.put(
        f"/v1/host/matches/{semis[0]['id']}/result",
        headers=keyed(coach_headers),
        json={"outcome": "completed", "winner": "a", "sets": [{"a": 6, "b": 4}]},
    )
    assert first.is_success, first.text[:200]
    semi2 = semis[1]
    loser_name = semi2["b"]["names"][0]
    loser_headers, loser_reg = names[loser_name]
    left = await api.post(f"/v1/registrations/{loser_reg}/cancel", headers=keyed(loser_headers), json={})
    assert left.is_success, left.text[:200]
    second = await api.put(
        f"/v1/host/matches/{semi2['id']}/result",
        headers=keyed(coach_headers),
        json={"outcome": "walkover", "winner": "b"},
    )
    assert second.is_success, second.text[:200]
    [final_after] = [m for r in await _rounds() if r["round"] == len(rounds) for m in r["matches"]]
    assert final_after["outcome"] == "walkover"
    assert final_after["winner"] == "a"
    _ = database


async def test_round_robin_tables(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers, "singles", "Round robin")
    regs = [await _enter(api, event_id, option_id, f"G{i} Player") for i in range(1, 5)]
    by_reg = {reg_id: headers for headers, _, reg_id in regs}
    made = await api.post(f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "round_robin", "seeding": "random"})
    assert made.status_code == 201, made.text[:200]

    async def _view() -> dict:
        return (await api.get(f"/v1/events/{event_id}/options/{option_id}/draw", headers=coach_headers)).json()

    matches = [m for r in (await _view())["rounds"] for m in r["matches"]]
    assert len(matches) == 6
    victors = {
        frozenset({"G1 Player", "G2 Player"}): "G1 Player",
        frozenset({"G1 Player", "G4 Player"}): "G1 Player",
        frozenset({"G1 Player", "G3 Player"}): "G3 Player",
        frozenset({"G2 Player", "G3 Player"}): "G2 Player",
        frozenset({"G2 Player", "G4 Player"}): "G2 Player",
        frozenset({"G3 Player", "G4 Player"}): "G4 Player",
    }
    scripts = {
        frozenset({"G1 Player", "G2 Player"}): ([{"a": 6, "b": 4}, {"a": 4, "b": 6}], {"a": 11, "b": 9}),
        frozenset({"G1 Player", "G4 Player"}): ([{"a": 6, "b": 4}, {"a": 6, "b": 4}], None),
        frozenset({"G1 Player", "G3 Player"}): ([{"a": 6, "b": 4}], None),
        frozenset({"G2 Player", "G3 Player"}): ([{"a": 6, "b": 4}, {"a": 6, "b": 4}], None),
        frozenset({"G2 Player", "G4 Player"}): ([{"a": 6, "b": 4}, {"a": 6, "b": 4}], None),
        frozenset({"G3 Player", "G4 Player"}): ([{"a": 6, "b": 4}], None),
    }
    for m in matches:
        pair = frozenset({m["a"]["names"][0], m["b"]["names"][0]})
        winner = victors[pair]
        side = "a" if m["a"]["names"][0] == winner else "b"
        sets, tiebreak = scripts[pair]
        if side == "b":
            sets = [{"a": x["b"], "b": x["a"]} for x in sets]
            tiebreak = {"a": tiebreak["b"], "b": tiebreak["a"]} if tiebreak else None
        body: dict = {"outcome": "completed", "winner": side, "sets": sets}
        if tiebreak:
            body["matchTiebreak"] = tiebreak
        done = await api.put(f"/v1/host/matches/{m['id']}/result", headers=keyed(coach_headers), json=body)
        assert done.is_success, done.text[:200]
    table = (await _view())["standings"]
    assert table is not None
    order = [entry["entry"]["names"][0] for entry in table]
    assert order == ["G1 Player", "G2 Player", "G4 Player", "G3 Player"]
    tags = ("11-9", "9-11")
    labels = [m["scoreLabel"] for r in (await _view())["rounds"] for m in r["matches"] if m["scoreLabel"] and any(t in m["scoreLabel"] for t in tags)]
    assert len(labels) == 1
    _ = by_reg
    _ = database


async def test_round_robin_sets_decide_and_skip_gone(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers, "singles", "Triangular")
    regs = [await _enter(api, event_id, option_id, f"H{i} Player") for i in range(1, 4)]
    by_name = {}
    for headers, _, reg_id in regs:
        [row] = await database.query("SELECT player_name AS n FROM event_registrations WHERE id = $1", [reg_id])
        by_name[row["n"]] = (headers, reg_id)
    made = await api.post(f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "round_robin", "seeding": "random"})
    assert made.status_code == 201, made.text[:200]

    async def _view() -> dict:
        return (await api.get(f"/v1/events/{event_id}/options/{option_id}/draw", headers=coach_headers)).json()

    matches = [m for r in (await _view())["rounds"] for m in r["matches"]]
    assert len(matches) == 3
    plans = {
        frozenset({"H1 Player", "H2 Player"}): ("H1 Player", [{"a": 7, "b": 5}, {"a": 7, "b": 5}]),
        frozenset({"H2 Player", "H3 Player"}): ("H2 Player", [{"a": 6, "b": 0}, {"a": 6, "b": 0}]),
        frozenset({"H1 Player", "H3 Player"}): ("H3 Player", [{"a": 6, "b": 4}]),
    }
    for m in matches:
        pair = frozenset({m["a"]["names"][0], m["b"]["names"][0]})
        winner, sets = plans[pair]
        side = "a" if m["a"]["names"][0] == winner else "b"
        oriented = sets if side == "a" else [{"a": s["b"], "b": s["a"]} for s in sets]
        done = await api.put(
            f"/v1/host/matches/{m['id']}/result", headers=keyed(coach_headers), json={"outcome": "completed", "winner": side, "sets": oriented}
        )
        assert done.is_success, done.text[:200]
    table = (await _view())["standings"]
    assert table is not None
    order = [entry["entry"]["names"][0] for entry in table]
    assert order == ["H1 Player", "H2 Player", "H3 Player"]
    headers, reg_id = by_name["H3 Player"]
    left = await api.post(f"/v1/registrations/{reg_id}/cancel", headers=keyed(headers), json={})
    assert left.is_success, left.text[:200]
    after = await api.get(f"/v1/events/{event_id}/options/{option_id}/draw", headers=coach_headers)
    assert after.status_code == 200
    _ = database


async def test_big_draw_labels_quarters(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers, "singles", "Big singles")
    for i in range(1, 9):
        await _enter(api, event_id, option_id, f"B{i} Player")
    made = await api.post(f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "single_elimination", "seeding": "random"})
    assert made.status_code == 201, made.text[:200]
    view = (await api.get(f"/v1/events/{event_id}/options/{option_id}/draw", headers=coach_headers)).json()
    labels = [r["label"] for r in view["rounds"]]
    assert labels == ["Quarterfinal", "Semifinal", "Final"]
    _ = database


async def test_cohost_loses_draw_perm_when_done(api: httpx.AsyncClient, database: db.Db) -> None:

    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers, "singles", "Open singles")
    regs = [await _enter(api, event_id, option_id, f"D{i} Player") for i in range(1, 3)]

    sam_teacher, sam_headers = await _people.coach("Sam Coach")
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(coach_headers), json={"userId": sam_teacher["userId"]})
    assert invited.status_code == 201, invited.text[:200]
    answered = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(sam_headers), json={"accept": True})
    assert answered.status_code == 204, answered.text[:200]
    await database.query("UPDATE events SET status = 'completed' WHERE id = $1", [event_id])
    late = await api.post(
        f"/v1/host/event-options/{option_id}/draw",
        headers={**keyed(sam_headers), "Idempotency-Key": uuid4().hex},
        json={"format": "single_elimination", "seeding": "random"},
    )
    assert late.status_code == 403, late.text[:200]
    assert late.json()["error"]["details"]["reason"] == "not_allowed"
    _ = uuid4
    _ = regs
    _ = database
