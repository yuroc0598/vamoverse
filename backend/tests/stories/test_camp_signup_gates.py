from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import fresh_phone, keyed, onboard_player, signup
from tests.stories.test_match_pairing import _match


async def _camp(api: httpx.AsyncClient, audience: str = "adults", capacity: int = 20, waiver: bool = False) -> tuple[dict, str, str]:
    teacher, headers = await people.coach("Coach Alex")
    await people.pay_methods(api, headers)
    await people.connect_card(api, teacher)
    made = await world.camp(
        teacher,
        title="Camp",
        methods=["card", "cash"],
        audience=audience,
        capacity=capacity,
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        **({"waiverBody": "Tennis has risks."} if waiver else {}),
        options=[{"label": "Whole camp", "priceCents": 4000}],
        schedule={"startDate": world.in_days(10), "endDate": world.in_days(13), "startTime": "09:00", "endTime": "12:00"},
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 ORDER BY price_cents DESC LIMIT 1", [event_id])
    return headers, event_id, option["id"]


async def _signup(api: httpx.AsyncClient, event_id: str, option_id: str, player_id: str, headers: dict, **extra) -> httpx.Response:
    return await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(headers), "Idempotency-Key": uuid4().hex},
        json={"optionId": option_id, "playerId": player_id, "photoConsent": True, **extra},
    )


async def test_signup_to_a_missing_option_is_refused(api: httpx.AsyncClient) -> None:
    _, event_id, _ = await _camp(api)
    maya = await world.player("Maya Chen")
    denied = await _signup(api, event_id, "eop_000000000000000000000000", await people.player_id(maya["userId"]), await on_the_phone(maya))
    assert denied.status_code == 404, denied.text[:300]


async def test_partner_code_on_a_singles_division_is_refused(api: httpx.AsyncClient) -> None:

    coach_headers = await people.card_coach(api)
    event_id, option_id = await _match(api, coach_headers, format="singles", label="Open singles")

    headers = await onboard_player(api, await signup(api, fresh_phone(), "Zed Player"), "Zed Player")
    players = (await api.get("/v1/players", headers=headers)).json()["items"]
    player_id = next(p["id"] for p in players if p["guardianUserId"] is None)
    denied = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(headers),
        json={"optionId": option_id, "playerId": player_id, "photoConsent": True, "partner": {"inviteCode": "deadbeef"}},
    )
    assert (denied.status_code, denied.json()["error"]["details"]["reason"]) == (400, "partner_invalid")


async def test_consent_missing_junior_cannot_sign_up(api: httpx.AsyncClient) -> None:
    _, event_id, option_id = await _camp(api, audience="all")
    dave = await world.player("Dave Kim")
    [junior] = await people.kids(dave, ("Noah Kim",), "green_ball")
    await _db.db.query("DELETE FROM guardian_consents WHERE player_id = $1", [junior["id"]])
    denied = await _signup(api, event_id, option_id, junior["id"], await on_the_phone(dave), method="cash")
    assert (denied.status_code, denied.json()["error"]["details"]["reason"]) == (403, "consent_missing")


async def test_waiver_gates(api: httpx.AsyncClient) -> None:
    coach_headers, event_id, option_id = await _camp(api, waiver=True)
    [waiver] = await _db.db.query("SELECT id FROM event_waivers WHERE event_id = $1 ORDER BY version DESC LIMIT 1", [event_id])
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    player_id = await people.player_id(maya["userId"])
    bare = await _signup(api, event_id, option_id, player_id, mine)
    assert (bare.status_code, bare.json()["error"]["details"]["reason"]) == (400, "waiver_required")
    await api.put(f"/v1/host/events/{event_id}/waiver", headers=keyed(coach_headers), json={"body": "Version two."})
    stale = await _signup(api, event_id, option_id, player_id, mine, waiver={"waiverId": waiver["id"], "signatureName": "Maya Chen", "agree": True})
    assert (stale.status_code, stale.json()["error"]["details"]["reason"]) == (409, "waiver_outdated")


async def test_family_order_replay_and_double_book(api: httpx.AsyncClient) -> None:
    _, event_id, option_id = await _camp(api, audience="all")
    dave = await world.player("Dave Kim")
    juniors = await people.kids(dave, ("Noah Kim", "Leo Kim"), "green_ball")
    mine = await on_the_phone(dave)
    [dave_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [dave["userId"]])
    body = {
        "entries": [{"optionId": option_id, "playerId": dave_player["id"]}, *[{"optionId": option_id, "playerId": j["id"]} for j in juniors]],
        "photoConsent": True,
        "method": "cash",
    }
    first = await api.post(f"/v1/events/{event_id}/registrations", headers={**keyed(mine), "Idempotency-Key": "order-replay-1"}, json=body)
    assert first.status_code in (200, 201), first.text[:300]
    assert len(first.json()["registrations"]) == 3
    await _db.db.query("DELETE FROM api_requests WHERE key = 'order-replay-1'")
    again = await api.post(f"/v1/events/{event_id}/registrations", headers={**keyed(mine), "Idempotency-Key": "order-replay-1"}, json=body)
    assert again.status_code in (200, 201), again.text[:300]
    assert "Idempotency-Replayed" not in again.headers
    assert again.json()["order"]["id"] == first.json()["order"]["id"]
    assert sorted(r["id"] for r in again.json()["registrations"]) == sorted(r["id"] for r in first.json()["registrations"])
    double = await api.post(f"/v1/events/{event_id}/registrations", headers={**keyed(mine), "Idempotency-Key": "order-replay-2"}, json=body)
    assert (double.status_code, double.json()["error"]["details"]["reason"]) == (409, "already_booked")


async def test_family_order_bigger_than_the_camp_is_refused(api: httpx.AsyncClient) -> None:
    _, event_id, option_id = await _camp(api, audience="all", capacity=2)
    await _db.db.query("UPDATE event_options SET capacity = 2 WHERE id = $1", [option_id])
    dave = await world.player("Dave Kim")
    juniors = await people.kids(dave, ("Noah Kim", "Leo Kim"), "green_ball")
    mine = await on_the_phone(dave)
    [dave_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [dave["userId"]])
    denied = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={
            "entries": [{"optionId": option_id, "playerId": dave_player["id"]}, *[{"optionId": option_id, "playerId": j["id"]} for j in juniors]],
            "photoConsent": True,
            "method": "cash",
        },
    )
    assert denied.status_code == 409, denied.text[:300]
    assert denied.json()["error"]["details"]["reason"] == "not_enough_spots"
    assert await _db.db.query("SELECT count(*)::int AS n FROM event_registrations WHERE option_id = $1 AND status <> 'expired'", [option_id]) == [{"n": 0}]
