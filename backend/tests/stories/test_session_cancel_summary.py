import re

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def _card_coach(api: httpx.AsyncClient) -> tuple[dict[str, str], dict]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'coachvenmo' WHERE id = $1", [provider])
    [user] = await db.db.query("SELECT id FROM users WHERE display_name = 'Alex Rivera'")
    return coach_headers, {"userId": user["id"], "providerId": provider}


async def _player(api: httpx.AsyncClient, name: str) -> tuple[dict[str, str], str]:
    player_headers = await onboard_player(api, await signup(api, fresh_phone(), name), name)
    [me] = (await api.get("/v1/players", headers=player_headers)).json()["items"]
    return player_headers, me["id"]


async def test_session_cancel_summary_mixed_money(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, teacher = await _card_coach(api)
    lesson = await world.lesson(teacher, priceCents=5000, methods=["card", "venmo"], audience="all", kind="group", capacity=6)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    session_id = session["id"]

    card_headers, card_id = await _player(api, "Card Camper")
    placed = await api.post("/v1/bookings", headers=keyed(card_headers), json={"sessionId": session_id, "playerIds": [card_id], "method": "card"})
    assert placed.status_code == 201, placed.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", placed.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})

    venmo_headers, venmo_id = await _player(api, "Venmo Camper")
    placed = await api.post("/v1/bookings", headers=keyed(venmo_headers), json={"sessionId": session_id, "playerIds": [venmo_id], "method": "venmo"})
    assert placed.status_code == 201, placed.text[:300]
    venmo_booking = placed.json()["booking"]["id"]
    got_it = await api.post(f"/v1/coach/bookings/{venmo_booking}/mark-paid", headers=keyed(coach), json={"method": "venmo"})
    assert got_it.is_success, got_it.text[:300]

    sarah_headers, sarah_id = await _player(api, "Sarah Said")
    placed = await api.post("/v1/bookings", headers=keyed(sarah_headers), json={"sessionId": session_id, "playerIds": [sarah_id], "method": "venmo"})
    assert placed.status_code == 201, placed.text[:300]
    sarah_booking = placed.json()["booking"]["id"]
    sent = await api.post(f"/v1/bookings/{sarah_booking}/mark-sent", headers=keyed(sarah_headers), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]

    broke_headers, broke_id = await _player(api, "Broke Camper")
    placed = await api.post("/v1/bookings", headers=keyed(broke_headers), json={"sessionId": session_id, "playerIds": [broke_id], "method": "venmo"})
    assert placed.status_code == 201, placed.text[:300]

    cancelled = await api.post(f"/v1/coach/sessions/{session_id}/cancel", headers=keyed(coach), json={"reason": "rain"})
    assert cancelled.is_success, cancelled.text[:300]
    view = await api.get(f"/v1/coach/sessions/{session_id}", headers=coach)
    assert view.is_success, view.text[:300]
    summary = view.json()["cancelSummary"]
    assert summary["reason"] == "rain" and summary["cancelledBy"] == "Alex Rivera" and summary["cancelledAt"] is not None
    assert summary["headline"].endswith("was cancelled for rain.")
    assert summary["cardBackCents"] == 5000 and summary["cardFeeBackCents"] > 0
    [to_send] = summary["toSend"]
    assert (to_send["playerName"], to_send["amountCents"], to_send["way"]) == ("Venmo Camper", 5000, "venmo")
    assert to_send["markSent"]["command"] == "bookings.refundSent"
    assert to_send["markSent"]["input"]["bookingId"] == to_send["bookingId"]
    [to_check] = summary["toCheck"]
    assert to_check["line"] == "Sarah says they paid $50 by Venmo."
    [unpaid] = summary["unpaid"]
    assert unpaid["playerName"] == "Broke Camper"
    assert summary["sums"] == {"autoBackCents": 5000 + summary["cardFeeBackCents"], "toSendCents": 5000}


async def test_session_cancel_summary_null_when_scheduled(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, teacher = await _card_coach(api)
    lesson = await world.lesson(teacher, priceCents=5000, methods=["venmo"], audience="all", kind="group", capacity=6)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    view = await api.get(f"/v1/coach/sessions/{session['id']}", headers=coach)
    assert view.is_success, view.text[:300]
    assert view.json()["cancelSummary"] is None
