import re
from uuid import uuid4

import httpx

from app.core import db as _db
from tests.stories.conftest import fresh_phone, keyed, onboard_player, signup
from tests.stories.people import card_coach
from tests.stories.test_match_pairing import _enter, _match


async def _code(api: httpx.AsyncClient, headers: dict, reg: str) -> str:
    detail = await api.get(f"/v1/registrations/{reg}", headers=headers)
    assert detail.status_code == 200, detail.text[:300]
    return re.search(r"partner=([A-Za-z0-9_-]{8})$", detail.json()["partnerLink"]).group(1)


async def _join_with_code(api: httpx.AsyncClient, event_id: str, option_id: str, name: str, code: str) -> httpx.Response:
    headers = await onboard_player(api, await signup(api, fresh_phone(), name), name)
    players = (await api.get("/v1/players", headers=headers)).json()["items"]
    player_id = next(p["id"] for p in players if p["guardianUserId"] is None)
    return await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(headers),
        json={"optionId": option_id, "playerId": player_id, "photoConsent": True, "partner": {"inviteCode": code}},
    )


async def test_bad_partner_code_is_refused(api: httpx.AsyncClient) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers)
    refused = await _join_with_code(api, event_id, option_id, "Cat Player", "deadbeef")
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (400, "partner_invalid")


async def test_used_partner_code_is_refused(api: httpx.AsyncClient) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers)
    ann_headers, _, ann_reg = await _enter(api, event_id, option_id, "Ann Player")
    code = await _code(api, ann_headers, ann_reg)
    good = await _join_with_code(api, event_id, option_id, "Bea Player", code)
    assert good.status_code in (200, 201), good.text[:300]
    taken = await _join_with_code(api, event_id, option_id, "Cat Player", code)
    assert (taken.status_code, taken.json()["error"]["details"]["reason"]) == (409, "partner_taken")


async def test_host_pair_refusals(api: httpx.AsyncClient) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers)
    _, _, ann_reg = await _enter(api, event_id, option_id, "Ann Player")
    _, _, bea_reg = await _enter(api, event_id, option_id, "Bea Player")

    async def pair(a: str, b: str) -> tuple[int, str]:
        answer = await api.post(
            f"/v1/host/registrations/{a}/pair", headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex}, json={"partnerRegistrationId": b}
        )
        if answer.status_code in (200, 201, 204):
            return answer.status_code, ""
        body = answer.json()["error"]
        return answer.status_code, (body.get("details") or {}).get("reason", body.get("message", ""))

    assert await pair(ann_reg, ann_reg) == (400, "pair_invalid")
    missing = await api.post(
        "/v1/host/registrations/reg_000000000000000000000000/pair",
        headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex},
        json={"partnerRegistrationId": bea_reg},
    )
    assert missing.status_code == 404, missing.text[:300]
    assert await pair(ann_reg, bea_reg) == (204, "")
    assert await pair(ann_reg, bea_reg) == (409, "partner_taken")
    gone = await api.post(
        f"/v1/host/registrations/{ann_reg}/pair",
        headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex},
        json={"partnerRegistrationId": "reg_000000000000000000000000"},
    )
    assert gone.status_code == 404, gone.text[:300]
    event2, option2 = await _match(api, coach_headers)
    _, _, outsider_reg = await _enter(api, event2, option2, "Zed Player")
    assert await pair(bea_reg, outsider_reg) == (400, "pair_invalid")
    await _db.db.query("UPDATE event_options SET capacity = 2 WHERE id = $1", [option_id])
    _, _, cat_reg = await _enter(api, event_id, option_id, "Cat Player")
    assert await pair(cat_reg, bea_reg) == (409, "pair_invalid")


async def test_pairs_lock_once_the_draw_is_made(api: httpx.AsyncClient) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers)
    _, _, ann_reg = await _enter(api, event_id, option_id, "Ann Player")
    _, _, bea_reg = await _enter(api, event_id, option_id, "Bea Player")
    _, _, cat_reg = await _enter(api, event_id, option_id, "Cat Player")
    _, _, dan_reg = await _enter(api, event_id, option_id, "Dan Player")
    for a, b in ((ann_reg, bea_reg), (cat_reg, dan_reg)):
        joined = await api.post(
            f"/v1/host/registrations/{a}/pair", headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex}, json={"partnerRegistrationId": b}
        )
        assert joined.is_success, joined.text[:300]
    made = await api.post(f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "single_elimination", "seeding": "random"})
    assert made.is_success, made.text[:300]
    paired = await api.post(
        f"/v1/host/registrations/{ann_reg}/pair", headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex}, json={"partnerRegistrationId": bea_reg}
    )
    assert (paired.status_code, paired.json()["error"]["details"]["reason"]) == (409, "partner_taken")
    left = await api.post(f"/v1/host/registrations/{ann_reg}/unpair", headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex})
    assert (left.status_code, left.json()["error"]["details"]["reason"]) == (409, "draw_made")
    _ = (cat_reg, dan_reg)


async def test_two_left_alone_after_the_draw_are_not_paired(api: httpx.AsyncClient) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers)
    entered = [await _enter(api, event_id, option_id, f"{name} Player") for name in ("Ann", "Bea", "Cat", "Dan")]
    regs = [entry[2] for entry in entered]
    for a, b in ((regs[0], regs[1]), (regs[2], regs[3])):
        assert (await api.post(f"/v1/host/registrations/{a}/pair", headers=keyed(coach_headers), json={"partnerRegistrationId": b})).is_success
    draw = await api.post(f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "single_elimination", "seeding": "random"})
    assert draw.is_success, draw.text[:300]
    for headers, _, gone in (entered[0], entered[2]):
        left = await api.post(f"/v1/registrations/{gone}/cancel", headers=keyed(headers), json={})
        assert left.is_success, left.text[:300]
    paired = await api.post(f"/v1/host/registrations/{regs[1]}/pair", headers=keyed(coach_headers), json={"partnerRegistrationId": regs[3]})
    assert (paired.status_code, paired.json()["error"]["details"]["reason"]) == (409, "partner_taken")


async def test_unpair_of_stranger_and_single_is_refused(api: httpx.AsyncClient) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers)
    _, _, ann_reg = await _enter(api, event_id, option_id, "Ann Player")
    missing = await api.post("/v1/host/registrations/reg_000000000000000000000000/unpair", headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex})
    assert missing.status_code == 404, missing.text[:300]
    single = await api.post(f"/v1/host/registrations/{ann_reg}/unpair", headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex})
    assert (single.status_code, single.json()["error"]["details"]["reason"]) == (409, "not_paired")


async def test_cancelling_a_paired_player_unpairs_and_tells(api: httpx.AsyncClient) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers)
    ann_headers, _, ann_reg = await _enter(api, event_id, option_id, "Ann Player")
    code = await _code(api, ann_headers, ann_reg)
    _, _, bea_reg = await _enter(api, event_id, option_id, "Bea Player", partner={"inviteCode": code})
    left = await api.post(f"/v1/registrations/{ann_reg}/cancel", headers=keyed(ann_headers), json={})
    assert left.is_success, left.text[:300]
    pair = await _db.db.query("SELECT partner_registration_id FROM event_registrations WHERE id IN ($1, $2)", [ann_reg, bea_reg])
    assert all(r["partner_registration_id"] is None for r in pair)
    notes = await _db.db.query("SELECT title FROM notifications WHERE kind = 'event.paired' ORDER BY created_at, id")
    assert len(notes) >= 1


async def test_withdrawn_seed_hands_their_matches_over(api: httpx.AsyncClient, database) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _match(api, coach_headers)
    regs = [await _enter(api, event_id, option_id, f"W{i} Player") for i in range(1, 5)]
    for a, b in ((regs[0][2], regs[1][2]), (regs[2][2], regs[3][2])):
        joined = await api.post(
            f"/v1/host/registrations/{a}/pair", headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex}, json={"partnerRegistrationId": b}
        )
        assert joined.is_success, joined.text[:300]
    made = await api.post(f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "single_elimination", "seeding": "random"})
    assert made.is_success, made.text[:300]
    [seeded] = await _db.db.query("SELECT id FROM event_registrations WHERE seed IS NOT NULL LIMIT 1")
    assert seeded["id"] in [r[2] for r in regs]
    left = await api.post(
        f"/v1/host/registrations/{seeded['id']}/withdraw", headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex}, json={"reason": "hurt"}
    )
    assert left.is_success, left.text[:300]
    rows = await _db.db.query(
        "SELECT status, outcome FROM event_matches WHERE option_id = $1 AND (entry_a LIKE '%' || $2 || '%' OR entry_b LIKE '%' || $2 || '%')",
        [option_id, seeded["id"]],
    )
    assert [r for r in rows if r["status"] == "completed" and r["outcome"] == "walkover"] != []
