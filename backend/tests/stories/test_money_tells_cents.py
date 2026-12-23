import re
from datetime import date, datetime, timedelta

import httpx

from app.core import db
from tests.stories.conftest import business_at, fresh_phone, keyed, onboard_coach, onboard_player, signup


async def _card_coach(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    court = (await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})).json()
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return coach_headers, court["id"], provider


async def _mom(api: httpx.AsyncClient) -> tuple[dict[str, str], str]:
    mom_headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    me = (await api.get("/v1/players", headers=mom_headers)).json()["items"]
    return mom_headers, next(p for p in me if p["guardianUserId"] is None)["id"]


async def _paid_booking(api: httpx.AsyncClient, mom_headers: dict[str, str], mom: str, session: str) -> tuple[str, str]:
    booked = await api.post("/v1/bookings", headers=keyed(mom_headers), json={"sessionId": session, "playerIds": [mom], "method": "card"})
    assert booked.status_code == 201, booked.text[:300]
    booking_id = booked.json()["booking"]["id"]
    checkout = await api.post(f"/v1/bookings/{booking_id}/checkout", headers=keyed(mom_headers), json={})
    payment = re.search(r"id=(pay_[0-9a-f]+)", checkout.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    return booking_id, payment


async def test_a_late_cancel_keeps_half_the_price(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, court, _ = await _card_coach(api)
    start = (date.today() + timedelta(days=2)).isoformat()
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Clinic",
            "capacity": 8,
            "priceCents": 4000,
            "methods": ["card"],
            "courtId": court,
            "startDate": start,
            "startTime": "10:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert offered.is_success, offered.text[:300]
    mom_headers, mom = await _mom(api)
    session = (await api.get("/v1/sessions", headers=mom_headers, params={"limit": 5})).json()["items"][0]
    booking_id, payment = await _paid_booking(api, mom_headers, mom, session["id"])
    starts = datetime.fromisoformat(session["startsAt"].replace("Z", "+00:00"))
    business_at((starts - timedelta(minutes=90)).strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    cancelled = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(mom_headers), json={})
    assert cancelled.status_code == 200, cancelled.text[:300]
    assert cancelled.json()["booking"]["status"] == "late_cancelled"
    assert cancelled.json()["summary"] == "Late cancellation: $20 back (50% fee). The $1.51 card fee isn’t given back."
    [row] = await database.query(
        "SELECT (SELECT status FROM payments WHERE id = $1) AS payment,"
        " (SELECT coalesce(sum(amount_cents), 0) FROM payment_refunds WHERE payment_id = $1) AS refunded",
        [payment],
    )
    assert (row["payment"], row["refunded"]) == ("partially_refunded", 2000)


async def test_a_price_change_keeps_what_was_paid(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, court, _ = await _card_coach(api)
    start = (date.today() + timedelta(days=2)).isoformat()
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Clinic",
            "capacity": 8,
            "priceCents": 4000,
            "methods": ["card"],
            "courtId": court,
            "startDate": start,
            "startTime": "10:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    offering = offered.json()["offering"]
    mom_headers, mom = await _mom(api)
    session = (await api.get("/v1/sessions", headers=mom_headers, params={"limit": 5})).json()["items"][0]
    booking_id, _ = await _paid_booking(api, mom_headers, mom, session["id"])
    changed = await api.patch(f"/v1/coach/offerings/{offering['id']}", headers=coach_headers, json={"priceCents": 5000})
    assert changed.status_code == 200, changed.text[:300]
    assert changed.json()["offering"]["priceCents"] == 5000
    kept = (await api.get(f"/v1/bookings/{booking_id}", headers=mom_headers)).json()["booking"]
    assert (kept["priceCents"], kept["paymentStatus"], kept["status"]) == (4000, "paid", "confirmed")
    sam_headers = await onboard_player(api, await signup(api, fresh_phone(), "Sam Okafor"), "Sam Okafor")
    sam = next(p for p in (await api.get("/v1/players", headers=sam_headers)).json()["items"] if p["guardianUserId"] is None)
    quote = await api.post("/v1/quotes", headers=sam_headers, json={"sessionId": session["id"], "playerIds": [sam["id"]], "method": "card"})
    assert quote.json()["totalCents"] == 5181
    [row] = await database.query(
        "SELECT (SELECT count(*) FROM bookings WHERE offering_id = $1 AND price_cents = 4000) AS old, (SELECT price_cents FROM offerings WHERE id = $1) AS now",
        [offering["id"]],
    )
    assert (row["old"], row["now"]) == (1, 5000)
