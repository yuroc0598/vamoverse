import re
from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed
from tests.stories.test_match_pairing import _enter, _match


async def _camp(api: httpx.AsyncClient, audience: str = "adults") -> tuple[dict, str, str]:
    teacher, headers = await people.coach("Coach Alex")
    await people.pay_methods(api, headers)
    await people.connect_card(api, teacher)
    made = await world.camp(
        teacher,
        title="Camp",
        methods=["card", "venmo", "cash"],
        audience=audience,
        capacity=20,
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        options=[{"label": "Whole camp", "priceCents": 4000}],
        schedule={"startDate": world.in_days(10), "endDate": world.in_days(13), "startTime": "09:00", "endTime": "12:00"},
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 ORDER BY price_cents DESC LIMIT 1", [event_id])
    return headers, event_id, option["id"]


async def test_empty_and_repeated_picks_are_refused(api: httpx.AsyncClient) -> None:
    _, event_id, option_id = await _camp(api)
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    player_id = await people.player_id(maya["userId"])
    empty = await api.post(f"/v1/events/{event_id}/registrations", headers={**keyed(mine), "Idempotency-Key": uuid4().hex}, json={"photoConsent": True})
    assert (empty.status_code, empty.json()["error"]["details"]["reason"]) == (422, "players_required")
    twice = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={
            "entries": [{"optionId": option_id, "playerId": player_id}, {"optionId": option_id, "playerId": player_id}],
            "photoConsent": True,
            "method": "cash",
        },
    )
    assert (twice.status_code, twice.json()["error"]["details"]["reason"]) == (422, "players_repeated")
    _ = option_id


async def test_doubles_pairing_goes_one_at_a_time(api: httpx.AsyncClient) -> None:
    coach_headers = await people.card_coach(api)

    event_id, option_id = await _match(api, coach_headers)
    _, _, ann_reg = await _enter(api, event_id, option_id, "Ann Player")
    detail = await api.get(f"/v1/registrations/{ann_reg}", headers=coach_headers)
    assert detail.status_code in (200, 404)
    dave = await world.player("Dave Kim")
    juniors = await people.kids(dave, ("Noah Kim", "Leo Kim"), "green_ball")
    mine = await on_the_phone(dave)
    [dave_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [dave["userId"]])
    refused = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={
            "entries": [{"optionId": option_id, "playerId": dave_player["id"]}, {"optionId": option_id, "playerId": juniors[0]["id"]}],
            "photoConsent": True,
            "method": "cash",
            "partner": {"inviteCode": "deadbeef"},
        },
    )
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (400, "partner_invalid")


async def test_single_entry_codes_pair_one_at_a_time(api: httpx.AsyncClient) -> None:
    coach_headers = await people.card_coach(api)

    event_id, option_id = await _match(api, coach_headers)
    ann_headers, _, ann_reg = await _enter(api, event_id, option_id, "Ann Player")
    code = await api.get(f"/v1/registrations/{ann_reg}", headers=ann_headers)
    assert code.status_code == 200, code.text[:300]

    invite = re.search(r"partner=([A-Za-z0-9_-]{8})$", code.json()["partnerLink"]).group(1)
    zed = await world.player("Zed Zee")
    zed_headers = await on_the_phone(zed)
    joined = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(zed_headers), "Idempotency-Key": uuid4().hex},
        json={
            "entries": [{"optionId": option_id, "playerId": await people.player_id(zed["userId"]), "partnerCode": invite}],
            "photoConsent": True,
            "method": "cash",
        },
    )
    assert joined.status_code in (200, 201), joined.text[:300]
    [zed_reg] = await _db.db.query("SELECT partner_registration_id FROM event_registrations WHERE id = $1", [joined.json()["registrations"][0]["id"]])
    [ann_row] = await _db.db.query("SELECT partner_registration_id FROM event_registrations WHERE id = $1", [ann_reg])
    assert (zed_reg["partner_registration_id"], ann_row["partner_registration_id"]) == (ann_reg, joined.json()["registrations"][0]["id"])
    yan = await world.player("Yan Yeo")
    yan_headers = await on_the_phone(yan)
    looking = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(yan_headers), "Idempotency-Key": uuid4().hex},
        json={
            "entries": [{"optionId": option_id, "playerId": await people.player_id(yan["userId"]), "lookingForPartner": True}],
            "photoConsent": True,
            "method": "cash",
        },
    )
    assert looking.status_code in (200, 201), looking.text[:300]
    [waiting] = await _db.db.query("SELECT looking_for_partner FROM event_registrations WHERE id = $1", [looking.json()["registrations"][0]["id"]])
    assert waiting["looking_for_partner"] is True


async def test_strangers_cannot_touch_a_signup(api: httpx.AsyncClient) -> None:
    coach_headers, event_id, option_id = await _camp(api)
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={"optionId": option_id, "playerId": await people.player_id(maya["userId"]), "photoConsent": True, "method": "venmo"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    reg_id = placed.json()["registration"]["id"]
    zoe = await world.player("Zoe Zee")
    stranger = await on_the_phone(zoe)
    hidden = await api.post(f"/v1/registrations/{reg_id}/cancel", headers=keyed(stranger), json={})
    assert hidden.status_code == 404, hidden.text[:300]
    link = await api.post(f"/v1/registrations/{reg_id}/checkout", headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex}, json={})
    assert (link.status_code, link.json()["error"]["details"]["reason"]) == (403, "not_allowed")
    [day] = await _db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1", [event_id])
    preview = await api.get(f"/v1/registrations/{reg_id}/days/{day['id']}/cancel-preview", headers=keyed(coach_headers))
    assert (preview.status_code, preview.json()["error"]["details"]["reason"]) == (403, "not_allowed")
    pay = await api.post(f"/v1/registrations/{reg_id}/pay-balance", headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex}, json={})
    assert (pay.status_code, pay.json()["error"]["details"]["reason"]) == (403, "not_allowed")
    gone = await api.post(f"/v1/registrations/{reg_id}/cancel", headers=keyed(coach_headers), json={})
    assert (gone.status_code, gone.json()["error"]["details"]["reason"]) == (403, "not_allowed")
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert (sent.status_code, sent.json()["error"]["details"]["reason"]) == (403, "not_allowed")


async def test_family_balance_link_covers_the_whole_order(api: httpx.AsyncClient) -> None:
    _, event_id, option_id = await _camp(api, audience="all")
    dave = await world.player("Dave Kim")
    juniors = await people.kids(dave, ("Noah Kim", "Leo Kim"), "green_ball")
    mine = await on_the_phone(dave)
    [dave_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [dave["userId"]])
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={
            "entries": [{"optionId": option_id, "playerId": dave_player["id"]}, *[{"optionId": option_id, "playerId": j["id"]} for j in juniors]],
            "photoConsent": True,
            "method": "venmo",
        },
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    regs = placed.json()["registrations"]
    assert len(regs) == 3
    link = await api.post(f"/v1/registrations/{regs[0]['id']}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert link.status_code == 200, link.text[:300]
    assert link.json()["checkoutUrl"] is not None
    await people.pay_checkout(api, link.json()["checkoutUrl"])
    rows = await _db.db.query("SELECT payment_status FROM event_registrations WHERE id = ANY($1)", [[r["id"] for r in regs]])
    assert [r["payment_status"] for r in rows] == ["paid", "paid", "paid"]
