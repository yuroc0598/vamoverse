import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import business_at, fresh_phone, keyed, onboard_coach, onboard_player, signup


async def test_money_summary_holds_every_row_kind(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    court = (await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "C"})).json()
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    [prow] = await db.db.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    await db.db.query("UPDATE providers SET cancel_window_hours = 72, late_cancel_fee_pct = 50, venmo_handle = 'alex-rivera' WHERE id = $1", [prow["id"]])
    filed = await api.post("/v1/coach/safety-check", headers=keyed(coach_headers), json={"method": "background_check", "reference": "CHK-1"})
    assert filed.status_code == 204
    admin_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Dana Admin"), "Dana Admin")
    [admin] = await db.db.query("SELECT id FROM users WHERE display_name = 'Dana Admin'")
    await db.db.query("UPDATE users SET is_admin = true WHERE id = $1", [admin["id"]])
    assert (await api.post(f"/v1/admin/safety-checks/{prow['id']}/review", headers=keyed(admin_headers), json={"approve": True})).status_code == 204

    start = (date.today() + timedelta(days=2)).isoformat()
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Clinic",
            "audience": "adults",
            "capacity": 8,
            "priceCents": 4000,
            "methods": ["card", "venmo"],
            "courtId": court["id"],
            "startDate": start,
            "startTime": "10:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert offered.is_success, offered.text[:300]
    session_id = (await api.get("/v1/sessions", headers=coach_headers, params={"limit": 5})).json()["items"][0]["id"]

    card_headers = await onboard_player(api, await signup(api, fresh_phone(), "Card Pam"), "Card Pam")
    [card_player] = (await api.get("/v1/players", headers=card_headers)).json()["items"]
    card_booked = await api.post(
        "/v1/bookings", headers=keyed(card_headers), json={"sessionId": session_id, "playerIds": [card_player["id"]], "method": "card"}
    )
    assert card_booked.status_code == 201, card_booked.text[:300]
    checkout = await api.post(f"/v1/bookings/{card_booked.json()['booking']['id']}/checkout", headers=keyed(card_headers), json={})
    card_payment = re.search(r"id=(pay_[0-9a-f]+)", checkout.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": card_payment})

    venmo_headers = await onboard_player(api, await signup(api, fresh_phone(), "Venmo Vin"), "Venmo Vin")
    [venmo_player] = (await api.get("/v1/players", headers=venmo_headers)).json()["items"]
    venmo_booked = await api.post(
        "/v1/bookings", headers=keyed(venmo_headers), json={"sessionId": session_id, "playerIds": [venmo_player["id"]], "method": "venmo"}
    )
    assert venmo_booked.status_code == 201, venmo_booked.text[:300]
    venmo_bid = venmo_booked.json()["booking"]["id"]
    assert (await api.post(f"/v1/bookings/{venmo_bid}/mark-sent", headers=keyed(venmo_headers), json={"method": "venmo"})).status_code == 200

    cash_headers = await onboard_player(api, await signup(api, fresh_phone(), "Cash Cat"), "Cash Cat")
    [cash_player] = (await api.get("/v1/players", headers=cash_headers)).json()["items"]
    cash_booked = await api.post(
        "/v1/bookings", headers=keyed(cash_headers), json={"sessionId": session_id, "playerIds": [cash_player["id"]], "method": "venmo"}
    )
    assert cash_booked.status_code == 201, cash_booked.text[:300]

    weekly = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "private",
            "title": "Weekly Private",
            "audience": "adults",
            "capacity": 1,
            "priceCents": 4000,
            "methods": ["card"],
            "courtId": court["id"],
            "startDate": start,
            "repeatWeekdays": [date.fromisoformat(start).isoweekday() % 7],
            "startTime": "18:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert weekly.is_success, weekly.text[:300]
    weeks = await database.query(
        "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [weekly.json()["offering"]["id"]]
    )
    assert len(weeks) >= 2
    series = await api.post(
        "/v1/bookings",
        headers=keyed(card_headers),
        json={"sessionId": weeks[0]["id"], "playerIds": [card_player["id"]], "method": "card", "repeat": {"untilDate": start}},
    )
    assert series.status_code == 201, series.text[:300]

    summary = await api.get("/v1/coach/money/summary", headers=coach_headers)
    assert summary.status_code == 200, summary.text[:300]
    body = summary.json()
    assert len(body["recent"]) >= 1
    assert len(body["owed"]) >= 1
    assert len(body["rows"]) >= 1
    assert len(body["claims"]["rows"]) >= 1
    assert body["comingUp"] is not None and len(body["comingUp"]["rows"]) >= 1

    session = (await api.get(f"/v1/sessions/{session_id}", headers=venmo_headers)).json()["session"]
    from datetime import datetime

    starts = datetime.fromisoformat(session["startsAt"].replace("Z", "+00:00"))
    business_at((starts - timedelta(minutes=90)).strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    late = await api.post(f"/v1/bookings/{venmo_bid}/cancel", headers=keyed(venmo_headers), json={})
    assert late.status_code == 200, late.text[:300]

    cash_bid = cash_booked.json()["booking"]["id"]
    assert (await api.post(f"/v1/coach/bookings/{cash_bid}/mark-paid", headers=keyed(coach_headers), json={"method": "venmo"})).status_code == 200
    cash_late = await api.post(f"/v1/bookings/{cash_bid}/cancel", headers=keyed(cash_headers), json={})
    assert cash_late.status_code == 200, cash_late.text[:300]

    noshow_headers = await onboard_player(api, await signup(api, fresh_phone(), "No Show Ned"), "No Show Ned")
    [noshow_player] = (await api.get("/v1/players", headers=noshow_headers)).json()["items"]
    noshow_booked = await api.post(
        "/v1/bookings", headers=keyed(noshow_headers), json={"sessionId": session_id, "playerIds": [noshow_player["id"]], "method": "venmo"}
    )
    assert noshow_booked.status_code == 201, noshow_booked.text[:300]
    noshow_bid = noshow_booked.json()["booking"]["id"]
    assert (await api.post(f"/v1/bookings/{noshow_bid}/mark-sent", headers=keyed(noshow_headers), json={"method": "venmo"})).status_code == 200
    business_at((starts + timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    marked = await api.put(f"/v1/coach/bookings/{noshow_bid}/attendance", headers=keyed(coach_headers), json={"outcome": "no_show"})
    assert marked.status_code == 200, marked.text[:300]

    start2 = (date.today() + timedelta(days=5)).isoformat()
    end2 = (date.today() + timedelta(days=7)).isoformat()
    camp = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Camp",
            "capacity": 20,
            "schedule": {"startDate": start2, "endDate": end2, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 0, "lateRefundPct": 0},
            "methods": ["cash"],
            "options": [{"label": "Whole camp", "priceCents": 3000}],
        },
    )
    assert camp.status_code == 201, camp.text[:300]
    event_id, option_id = camp.json()["event"]["id"], camp.json()["options"][0]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))).is_success
    [camper] = (await api.get("/v1/players", headers=cash_headers)).json()["items"]
    reg = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(cash_headers),
        json={"optionId": option_id, "playerId": camper["id"], "photoConsent": True, "method": "cash"},
    )
    assert reg.status_code == 201, reg.text[:300]

    detail = await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)
    assert detail.status_code == 200, detail.text[:300]
    assert detail.json()["counts"]["confirmed"] >= 1

    full = await api.get("/v1/coach/money/summary", headers=coach_headers)
    assert full.status_code == 200, full.text[:300]
    filled = full.json()
    assert len(filled["toRefund"]) >= 1
    assert len(filled["owedEvents"]) >= 1
    assert filled["claimChecks"] is not None and len(filled["claimChecks"]["rows"]) >= 1

    now_month = world.in_days(0)[:7]
    month = await api.get(f"/v1/coach/money/months/{now_month}", headers=coach_headers)
    assert month.status_code == 200, month.text[:300]
    assert len(month.json()["rows"]) >= 1
    month_csv = await api.get(f"/v1/coach/money/months/{now_month}/csv", headers=coach_headers)
    assert month_csv.status_code == 200, month_csv.text[:300]
    assert month_csv.json()["filename"] == f"vamoverse-{now_month}.csv"
