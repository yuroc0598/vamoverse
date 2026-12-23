import re
from datetime import date, datetime, timedelta

import httpx

from app.core import db
from tests.stories.conftest import business_at, fresh_phone, keyed, onboard_coach, onboard_player, signup


async def _reviewed(api: httpx.AsyncClient, coach_headers: dict[str, str], provider_id: str) -> None:
    filed = await api.post("/v1/coach/safety-check", headers=keyed(coach_headers), json={"method": "background_check", "reference": "CHK-1"})
    assert filed.status_code == 204, filed.text[:200]
    admin_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Dana Admin"), "Dana Admin")
    [admin] = await db.db.query("SELECT id FROM users WHERE display_name = 'Dana Admin'")
    await db.db.query("UPDATE users SET is_admin = true WHERE id = $1", [admin["id"]])
    decision = await api.post(f"/v1/admin/safety-checks/{provider_id}/review", headers=keyed(admin_headers), json={"approve": True})
    assert decision.status_code == 204, decision.text[:200]


async def _card_coach(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    court = (await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})).json()
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    [row] = await db.db.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    await _reviewed(api, coach_headers, row["id"])
    return coach_headers, court["id"], row["id"]


async def test_a_parent_books_two_children_cancels_one_late_and_the_coach_lets_the_other_off(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, court_id, provider_id = await _card_coach(api)
    await db.db.query("UPDATE providers SET cancel_window_hours = 72, late_cancel_fee_pct = 50 WHERE id = $1", [provider_id])
    start = (date.today() + timedelta(days=2)).isoformat()
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Saturday Clinic",
            "audience": "all",
            "capacity": 8,
            "priceCents": 4000,
            "methods": ["card"],
            "courtId": court_id,
            "startDate": start,
            "startTime": "10:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert offered.is_success, offered.text[:300]
    session_id = (await api.get("/v1/sessions", headers=coach_headers, params={"limit": 5})).json()["items"][0]["id"]

    mom_headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    kids = []
    for name, year in (("Zoe Chen", 2018), ("Leo Chen", 2016)):
        made = await api.post(
            "/v1/players",
            headers=keyed(mom_headers),
            json={"displayName": name, "birthYear": year, "gender": "female", "guardianConsent": True, "level": {"tier": "red_ball"}},
        )
        assert made.is_success, made.text[:200]
        kids.append(made.json()["id"])

    booked = await api.post("/v1/bookings", headers=keyed(mom_headers), json={"sessionId": session_id, "playerIds": kids, "method": "card"})
    assert booked.status_code == 201, booked.text[:300]
    bookings = {b["playerId"]: b["id"] for b in booked.json()["bookings"]}
    assert set(bookings) == set(kids)
    payment = re.search(r"id=(pay_[0-9a-f]+)", booked.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    [order] = await database.query("SELECT status FROM payments WHERE id = $1", [payment])
    assert order["status"] == "succeeded"

    session = (await api.get(f"/v1/sessions/{session_id}", headers=mom_headers)).json()["session"]
    starts = datetime.fromisoformat(session["startsAt"].replace("Z", "+00:00"))
    business_at((starts - timedelta(minutes=90)).strftime("%Y-%m-%dT%H:%M:%S.000Z"))

    late = await api.post(f"/v1/bookings/{bookings[kids[0]]}/cancel", headers=keyed(mom_headers), json={})
    assert late.status_code == 200, late.text[:300]
    assert late.json()["booking"]["status"] == "late_cancelled"
    [kept] = await database.query(
        "SELECT status, (SELECT coalesce(sum(amount_cents), 0) FROM payment_refunds WHERE payment_id = $1) AS back FROM payments WHERE id = $1",
        [payment],
    )
    assert (kept["status"], kept["back"]) == ("partially_refunded", 2000)

    freed = await api.post(f"/v1/bookings/{bookings[kids[1]]}/cancel", headers=keyed(coach_headers), json={})
    assert freed.status_code == 200, freed.text[:300]
    other = (await api.get(f"/v1/bookings/{bookings[kids[1]]}", headers=mom_headers)).json()
    assert (other["booking"]["status"], other["booking"]["paymentStatus"]) == ("cancelled", "refunded")
