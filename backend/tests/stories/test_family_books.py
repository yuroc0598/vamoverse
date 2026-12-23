import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def test_a_family_signs_up_books_pays_and_cancels(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    court = await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})
    assert court.status_code == 201, court.text[:200]
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    assert connected.is_success, connected.text[:200]
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text)
    assert provider is not None
    linked = await api.post("/api/dev/simulate", json={"action": "connect", "id": provider.group(1)})
    assert linked.is_success, linked.text[:200]
    start = (date.today() + timedelta(days=2)).isoformat()
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Saturday Clinic",
            "capacity": 8,
            "priceCents": 4000,
            "methods": ["card"],
            "courtId": court.json()["id"],
            "startDate": start,
            "startTime": "10:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert offered.is_success, offered.text[:200]

    mom_headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    junior = await api.post(
        "/v1/players",
        headers=keyed(mom_headers),
        json={"displayName": "Zoe Chen", "birthYear": 2018, "gender": "female", "guardianConsent": True, "level": {"tier": "red_ball"}},
    )
    assert junior.is_success, junior.text[:200]
    coaches = await api.get("/v1/coaches", headers=mom_headers, params={"limit": 5})
    assert coaches.status_code == 200 and any(c["name"] == "Alex Rivera" for c in coaches.json()["items"]), coaches.text[:200]
    sessions = await api.get("/v1/sessions", headers=mom_headers, params={"limit": 5})
    assert sessions.status_code == 200 and sessions.json()["items"], sessions.text[:200]
    session = sessions.json()["items"][0]
    me = (await api.get("/v1/players", headers=mom_headers)).json()["items"]
    mom = next(p for p in me if p["guardianUserId"] is None)
    quote = await api.post("/v1/quotes", headers=mom_headers, json={"sessionId": session["id"], "playerIds": [mom["id"]], "method": "card"})
    assert quote.is_success, quote.text[:200]
    assert (quote.json()["totalCents"], quote.json()["totalText"]) == (4151, "$41.51")

    booked = await api.post("/v1/bookings", headers=keyed(mom_headers), json={"sessionId": session["id"], "playerIds": [mom["id"]], "method": "card"})
    assert booked.status_code == 201, booked.text[:300]
    assert (booked.json()["booking"]["priceCents"], booked.json()["booking"]["processingFeeCents"]) == (4000, 151)
    booking_id = booked.json()["booking"]["id"]
    checkout = await api.post(f"/v1/bookings/{booking_id}/checkout", headers=keyed(mom_headers), json={})
    assert checkout.is_success, checkout.text[:200]
    payment = re.search(r"id=(pay_[0-9a-f]+)", checkout.json()["checkoutUrl"])
    assert payment is not None
    paid = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment.group(1)})
    assert paid.is_success, paid.text[:200]

    seen = await api.get(f"/v1/bookings/{booking_id}", headers=mom_headers)
    assert seen.is_success, seen.text[:200]
    assert (seen.json()["booking"]["status"], seen.json()["booking"]["paymentStatus"]) == ("confirmed", "paid")
    mine = await api.get("/v1/bookings", headers=mom_headers)
    assert mine.status_code == 200 and any(b["id"] == booking_id for b in mine.json()["items"]), mine.text[:200]

    cancelled = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(mom_headers), json={})
    assert cancelled.is_success, cancelled.text[:200]
    assert cancelled.json()["booking"]["paymentStatus"] == "refunded"
    gone = await api.get(f"/v1/bookings/{booking_id}", headers=mom_headers)
    assert (gone.json()["booking"]["status"], gone.json()["booking"]["paymentStatus"]) == ("cancelled", "refunded")

    [row] = await database.query(
        "SELECT (SELECT status FROM payments WHERE id = $1) AS payment, (SELECT count(*) FROM payment_refunds WHERE payment_id = $1) AS refunds",
        [payment.group(1)],
    )
    assert (row["payment"], row["refunds"]) == ("refunded", 1)
