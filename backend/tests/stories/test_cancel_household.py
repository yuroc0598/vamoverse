import logging
import re
import sys
from datetime import date, timedelta
from types import ModuleType
from typing import Any
from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.domains.bookings.service import cancelling
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def _card_coach(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    court = (await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})).json()
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    [row] = await db.db.query("SELECT id FROM providers WHERE id = $1", [provider])
    filed = await api.post("/v1/coach/safety-check", headers=keyed(coach_headers), json={"method": "background_check", "reference": "CHK-1"})
    assert filed.status_code == 204, filed.text[:200]
    admin_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Dana Admin"), "Dana Admin")
    [admin] = await db.db.query("SELECT id FROM users WHERE display_name = 'Dana Admin'")
    await db.db.query("UPDATE users SET is_admin = true WHERE id = $1", [admin["id"]])
    decision = await api.post(f"/v1/admin/safety-checks/{row['id']}/review", headers=keyed(admin_headers), json={"approve": True})
    assert decision.status_code == 204, decision.text[:200]
    return coach_headers, court["id"], row["id"]


async def _two_kids(api: httpx.AsyncClient, price_cents: int = 5500) -> tuple[dict[str, str], dict[str, str], str, str, str, str]:
    coach_headers, court_id, _ = await _card_coach(api)
    start = (date.today() + timedelta(days=9)).isoformat()
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Saturday Clinic",
            "audience": "all",
            "capacity": 8,
            "priceCents": price_cents,
            "methods": ["card"],
            "courtId": court_id,
            "startDate": start,
            "startTime": "14:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert offered.is_success, offered.text[:300]
    session_id = (await api.get("/v1/sessions", headers=coach_headers, params={"limit": 5})).json()["items"][0]["id"]
    mom_headers = await onboard_player(api, await signup(api, fresh_phone(), "Dave Kim"), "Dave Kim")
    kids = []
    for name, year in (("Noah Kim", 2018), ("Leo Kim", 2016)):
        made = await api.post(
            "/v1/players", headers=keyed(mom_headers), json={"displayName": name, "birthYear": year, "guardianConsent": True, "level": {"tier": "red_ball"}}
        )
        assert made.is_success, made.text[:200]
        kids.append(made.json()["id"])
    booked = await api.post("/v1/bookings", headers=keyed(mom_headers), json={"sessionId": session_id, "playerIds": kids, "method": "card"})
    assert booked.status_code == 201, booked.text[:300]
    assert "checkoutUrl" in booked.json(), booked.json().keys()
    payment = re.search(r"id=(pay_[0-9a-f]+)", booked.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    return mom_headers, coach_headers, session_id, kids[0], kids[1], payment


async def _quote(api: httpx.AsyncClient, mine: dict[str, str], booking_id: str) -> dict:
    seen = await api.get(f"/v1/bookings/{booking_id}", headers=mine)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["cancelQuote"]


async def test_cancel_quote_lists_each_child_and_the_together_money(api: httpx.AsyncClient) -> None:
    mine, _, _, _, _, _ = await _two_kids(api)
    [first] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Noah Kim'")
    quote = await _quote(api, mine, first["id"])
    assert [p["name"] for p in quote["players"]] == ["Leo Kim", "Noah Kim"]
    noah = next(p for p in quote["players"] if p["name"] == "Noah Kim")
    assert (noah["money"]["paidCents"], noah["money"]["lateFeeCents"], noah["money"]["cardFeeKeptCents"]) == (5500, 0, 0)
    assert noah["money"]["windowHours"] == 24
    assert (noah["money"]["feePercent"], noah["money"]["started"]) == (50, False)
    assert (quote["together"]["feePercent"], quote["together"]["started"]) == (50, False)
    assert noah["money"]["back"] == {"totalCents": 5680, "lines": [{"way": "card", "method": None, "priceCents": 5500, "cardFeeCents": 180, "lessons": 0}]}
    assert quote["together"]["back"]["totalCents"] == 11360
    assert quote["together"]["back"]["lines"] == [{"way": "card", "method": None, "priceCents": 11000, "cardFeeCents": 360, "lessons": 0}]
    assert quote["together"]["paidCents"] == 11000
    assert quote["version"]
    assert [p["isSelf"] for p in quote["players"]] == [False, False]
    assert noah["money"]["chargeAt"] is None
    assert noah["money"]["remainingBillCents"] is None
    assert quote["together"]["chargeAt"] is None


async def test_cancel_quote_marks_the_askers_own_spot(api: httpx.AsyncClient) -> None:
    mine, _, session_id, _, _, _ = await _two_kids(api)
    [mom] = await db.db.query("SELECT id FROM players WHERE user_id = (SELECT id FROM users WHERE display_name = 'Dave Kim')")
    booked = await api.post("/v1/bookings", headers=keyed(mine), json={"sessionId": session_id, "playerIds": [mom["id"]], "method": "card"})
    assert booked.status_code == 201, booked.text[:300]
    checkout = await api.post(f"/v1/bookings/{booked.json()['booking']['id']}/checkout", headers=keyed(mine), json={})
    payment = re.search(r"id=(pay_[0-9a-f]+)", checkout.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    [first] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Noah Kim'")
    quote = await _quote(api, mine, first["id"])
    by_name = {p["name"]: p for p in quote["players"]}
    assert by_name["Dave Kim"]["isSelf"] is True
    assert by_name["Noah Kim"]["isSelf"] is False


async def test_cancel_quote_shows_a_planned_card_charge(api: httpx.AsyncClient) -> None:
    mine, _, _, _, _, _ = await _two_kids(api)
    [noah] = await db.db.query("SELECT id, provider_id, booked_by_user_id FROM bookings WHERE player_name = 'Noah Kim'")
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key, charge_at)"
        " VALUES ($1, $2, $3, 'booking', $4, 5500, 'off_session', 'pending', 'dev', $5, now() + interval '1 day')",
        [f"pay_{uuid4().hex}", noah["provider_id"], noah["booked_by_user_id"], noah["id"], uuid4().hex],
    )
    quote = await _quote(api, mine, noah["id"])
    spot = next(p for p in quote["players"] if p["name"] == "Noah Kim")
    assert spot["money"]["chargeAt"] == spot["money"]["freeUntil"]
    assert quote["together"]["chargeAt"] == spot["money"]["freeUntil"]


async def test_cancel_quote_builds_the_same_version_twice(api: httpx.AsyncClient) -> None:
    mine, _, _, _, _, _ = await _two_kids(api)
    [first] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Noah Kim'")
    first_seen = await _quote(api, mine, first["id"])
    second_seen = await _quote(api, mine, first["id"])
    assert first_seen["version"] == second_seen["version"]


async def test_reported_payment_shows_its_amount_in_time_and_late(api: httpx.AsyncClient) -> None:
    mine, _, session_id, _, _, _ = await _two_kids(api)
    [noah] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Noah Kim'")
    await db.db.query("UPDATE providers SET venmo_handle = 'dave-kim' WHERE id = (SELECT provider_id FROM bookings WHERE id = $1)", [noah["id"]])
    await db.db.query("UPDATE offerings SET pay_methods = '{card,venmo}' WHERE id = (SELECT offering_id FROM bookings WHERE id = $1)", [noah["id"]])
    await db.db.query("UPDATE bookings SET pay_method = 'venmo', payment_status = 'due', card_timing = NULL WHERE id = $1", [noah["id"]])
    sent = await api.post(f"/v1/bookings/{noah['id']}/mark-sent", headers=keyed(mine), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:300]
    quote = await _quote(api, mine, noah["id"])
    spot = next(p for p in quote["players"] if p["name"] == "Noah Kim")
    assert (spot["money"]["paidCents"], spot["money"]["back"]["totalCents"]) == (5500, 5500)
    assert spot["money"]["back"]["lines"][0]["way"] == "if_arrived"
    assert spot["money"]["reportedCents"] == 5500
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '1 hour' WHERE id = $1", [session_id])
    late_quote = await _quote(api, mine, noah["id"])
    late_spot = next(p for p in late_quote["players"] if p["name"] == "Noah Kim")
    assert (late_spot["money"]["paidCents"], late_spot["money"]["lateFeeCents"]) == (5500, 2750)
    assert late_spot["money"]["back"]["totalCents"] == 2750
    assert late_spot["money"]["back"]["lines"][0]["way"] == "if_arrived"
    assert late_spot["money"]["reportedCents"] == 5500
    await db.db.query("UPDATE bookings SET sent_cents = 4000 WHERE id = $1", [noah["id"]])
    changed = await _quote(api, mine, noah["id"])
    assert changed["version"] != late_quote["version"]
    changed_spot = next(p for p in changed["players"] if p["name"] == "Noah Kim")
    assert changed_spot["money"]["reportedCents"] == 4000


async def test_together_back_matches_real_payback_free_late_and_mixed(api: httpx.AsyncClient) -> None:
    mine, _, session_id, noah_id, leo_id, _ = await _two_kids(api)
    [first] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Noah Kim'")
    free = await _quote(api, mine, first["id"])
    assert free["together"]["back"]["totalCents"] == 11360
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '1 hour' WHERE id = $1", [session_id])
    late = await _quote(api, mine, first["id"])
    assert late["together"]["back"]["totalCents"] == 5500
    assert late["together"]["back"]["lines"] == [{"way": "card", "method": None, "priceCents": 5500, "cardFeeCents": 0, "lessons": 0}]
    cancelled = await api.post(
        f"/v1/bookings/{first['id']}/cancel",
        headers=keyed(mine),
        json={"playerIds": [noah_id, leo_id], "version": late["version"], "reasonKey": "sick"},
    )
    assert cancelled.status_code == 200, cancelled.text[:300]
    [refunded] = await db.db.query(
        "SELECT COALESCE(SUM(refunded_cents), 0) AS total FROM payments WHERE booking_id IN (SELECT id FROM bookings WHERE session_id = $1)", [session_id]
    )
    assert refunded["total"] == 5500


async def test_cancel_for_one_of_two_children(api: httpx.AsyncClient) -> None:
    mine, _, _, noah_id, _, payment = await _two_kids(api)
    [first] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Noah Kim'")
    quote = await _quote(api, mine, first["id"])
    cancelled = await api.post(
        f"/v1/bookings/{first['id']}/cancel",
        headers=keyed(mine),
        json={"playerIds": [noah_id], "version": quote["version"], "reasonKey": "sick"},
    )
    assert cancelled.status_code == 200, cancelled.text[:300]
    body = cancelled.json()
    assert body["booking"]["status"] == "cancelled"
    assert "Leo Kim is still booked" in body["summary"]
    [noah] = await db.db.query("SELECT status, cancel_reason_key AS \"reason\" FROM bookings WHERE player_name = 'Noah Kim'")
    [leo] = await db.db.query("SELECT status FROM bookings WHERE player_name = 'Leo Kim'")
    assert (noah["status"], noah["reason"], leo["status"]) == ("cancelled", "sick", "confirmed")
    [back] = await db.db.query(
        "SELECT coalesce(sum(refund_requested_cents), 0) + coalesce(sum(fee_refund_requested_cents), 0) AS back FROM payments WHERE id = $1",
        [payment],
    )
    assert back["back"] == 5680
    [note] = await db.db.query("SELECT body FROM notifications WHERE kind = 'booking.cancelled' ORDER BY created_at DESC LIMIT 1")
    assert "Reason: Sick." in note["body"]


async def test_cancel_with_players_and_reason_but_no_version(api: httpx.AsyncClient) -> None:
    mine, _, _, noah_id, _, _ = await _two_kids(api)
    [first] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Noah Kim'")
    cancelled = await api.post(f"/v1/bookings/{first['id']}/cancel", headers=keyed(mine), json={"playerIds": [noah_id], "reasonKey": "sick"})
    assert cancelled.status_code == 200, cancelled.text[:300]
    [noah] = await db.db.query("SELECT status FROM bookings WHERE player_name = 'Noah Kim'")
    assert noah["status"] == "cancelled"


async def test_cancel_without_a_reason_changes_nothing(api: httpx.AsyncClient) -> None:
    mine, _, _, noah_id, _, _ = await _two_kids(api)
    [first] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Noah Kim'")
    quote = await _quote(api, mine, first["id"])
    refused = await api.post(f"/v1/bookings/{first['id']}/cancel", headers=keyed(mine), json={"playerIds": [noah_id], "version": quote["version"]})
    assert refused.status_code == 422, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] == "reason_required"
    [noah] = await db.db.query("SELECT status FROM bookings WHERE player_name = 'Noah Kim'")
    assert noah["status"] == "confirmed"


async def test_cancel_with_a_stale_quote_changes_nothing(api: httpx.AsyncClient) -> None:
    mine, _, session_id, noah_id, _, _ = await _two_kids(api)
    [first] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Noah Kim'")
    quote = await _quote(api, mine, first["id"])
    await db.db.query("UPDATE sessions SET starts_at = starts_at - interval '1 hour' WHERE id = $1", [session_id])
    stale = await api.post(
        f"/v1/bookings/{first['id']}/cancel",
        headers=keyed(mine),
        json={"playerIds": [noah_id], "version": quote["version"], "reasonKey": "sick"},
    )
    assert stale.status_code == 409, stale.text[:300]
    assert stale.json()["error"]["details"]["reason"] == "version_changed"
    assert stale.json()["error"]["details"]["cancelQuote"]["version"] != quote["version"]
    [noah] = await db.db.query("SELECT status FROM bookings WHERE player_name = 'Noah Kim'")
    assert noah["status"] == "confirmed"


async def test_cancel_twice_with_the_same_key_acts_once(api: httpx.AsyncClient) -> None:
    mine, _, _, noah_id, _, _ = await _two_kids(api)
    [first] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Noah Kim'")
    quote = await _quote(api, mine, first["id"])
    headers = {**mine, "Idempotency-Key": uuid4().hex}
    body = {"playerIds": [noah_id], "version": quote["version"], "reasonKey": "sick"}
    once = await api.post(f"/v1/bookings/{first['id']}/cancel", headers=headers, json=body)
    twice = await api.post(f"/v1/bookings/{first['id']}/cancel", headers=headers, json=body)
    assert (once.status_code, twice.status_code) == (200, 200)
    assert twice.json() == once.json()
    rows = await db.db.query("SELECT count(*) AS n FROM bookings WHERE player_name = 'Noah Kim' AND status = 'cancelled'")
    assert rows[0]["n"] == 1


async def test_coach_cancel_needs_a_reason_only_when_people_are_on_it(api: httpx.AsyncClient) -> None:
    coach_headers, court_id, provider_id = await _card_coach(api)
    start = (date.today() + timedelta(days=9)).isoformat()
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Empty Clinic",
            "audience": "all",
            "capacity": 8,
            "priceCents": 0,
            "methods": [],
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
    parent = await world.player("Pat Parent")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [provider_id])
    junior = await world.junior(parent, "Kid", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    await world.booked(parent, session_id, playerIds=[junior["id"]])
    coach = {**coach_headers}
    refused = await api.post(f"/v1/coach/sessions/{session_id}/cancel", headers=keyed(coach), json={})
    assert refused.status_code == 422, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] == "reason_required"
    done = await api.post(f"/v1/coach/sessions/{session_id}/cancel", headers=keyed(coach), json={"reasonKey": "weather"})
    assert done.status_code == 200, done.text[:300]
    [session] = await db.db.query('SELECT status, cancel_reason_key AS "reason" FROM sessions WHERE id = $1', [session_id])
    assert (session["status"], session["reason"]) == ("cancelled", "weather")
    [note] = await db.db.query("SELECT body FROM notifications WHERE kind = 'session.cancelled' ORDER BY created_at DESC LIMIT 1")
    assert "Reason: Weather." in note["body"]


async def test_coach_cancels_an_empty_session_without_a_reason(api: httpx.AsyncClient) -> None:
    coach_headers, court_id, _ = await _card_coach(api)
    start = (date.today() + timedelta(days=9)).isoformat()
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Empty Clinic",
            "audience": "all",
            "capacity": 8,
            "priceCents": 0,
            "methods": [],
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
    done = await api.post(f"/v1/coach/sessions/{session_id}/cancel", headers=keyed(coach_headers), json={})
    assert done.status_code == 200, done.text[:300]


async def test_cancel_day_with_a_reason_tells_everyone_why(api: httpx.AsyncClient) -> None:
    _, coach_headers, session_id, _, _, _ = await _two_kids(api)
    [session] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    day = session["starts_at"].date().isoformat()
    preview = await api.get(f"/v1/coach/days/{day}/cancel-lessons-preview", headers=coach_headers)
    assert preview.is_success, preview.text[:300]
    version = preview.json()["version"]
    refused = await api.post(f"/v1/coach/days/{day}/cancel-lessons", headers=keyed(coach_headers), json={"version": version})
    assert refused.status_code == 422, refused.text[:300]
    done = await api.post(f"/v1/coach/days/{day}/cancel-lessons", headers=keyed(coach_headers), json={"version": version, "reasonKey": "weather"})
    assert done.status_code == 200, done.text[:300]
    assert done.json()["cancelled"] >= 1
    [row] = await db.db.query('SELECT cancel_reason_key AS "reason" FROM sessions WHERE id = $1', [session_id])
    assert row["reason"] == "weather"
    [note] = await db.db.query("SELECT body FROM notifications WHERE kind = 'session.cancelled' ORDER BY created_at DESC LIMIT 1")
    assert "Reason: Weather." in note["body"]


async def test_cancel_lessons_day_without_a_version_is_refused(api: httpx.AsyncClient) -> None:
    _, coach_headers, session_id, _, _, _ = await _two_kids(api)
    [session] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session_id])
    day = session["starts_at"].date().isoformat()
    refused = await api.post(f"/v1/coach/days/{day}/cancel-lessons", headers=keyed(coach_headers), json={"reasonKey": "weather"})
    assert refused.status_code == 400, refused.text[:300]
    body = refused.json()["error"]
    assert body.get("details", {}).get("reason") == "version_missing", body
    assert "preview first" in body.get("message", ""), body


async def test_both_after_the_deadline_promises_what_really_comes_back(api: httpx.AsyncClient) -> None:
    mine, _, session_id, _, _, _ = await _two_kids(api)
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1", [session_id])
    [first] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Noah Kim'")
    quote = await _quote(api, mine, first["id"])
    each = [p["money"]["back"]["totalCents"] for p in quote["players"]]
    assert each == [2750, 2750]
    assert quote["together"]["lateFeeCents"] == 5500
    assert quote["together"]["back"] == {
        "totalCents": 5500,
        "lines": [{"way": "card", "method": None, "priceCents": 5500, "cardFeeCents": 0, "lessons": 0}],
    }
    done = await api.post(
        f"/v1/bookings/{first['id']}/cancel",
        headers=keyed(mine),
        json={"playerIds": [p["playerId"] for p in quote["players"]], "version": quote["version"], "reasonKey": "sick"},
    )
    assert done.status_code == 200, done.text[:300]
    [paid] = await db.db.query("SELECT sum(refund_requested_cents) AS back, sum(fee_refund_requested_cents) AS fee FROM payments")
    assert (int(paid["back"]), int(paid["fee"])) == (5500, 0)


async def _cancelled(api: httpx.AsyncClient, headers: dict[str, str], booking_id: str) -> dict:
    seen = await api.get(f"/v1/bookings/{booking_id}", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    body = seen.json()
    assert body["cancelled"] is not None
    return body["cancelled"]


async def test_cancelled_object_for_a_free_card_cancel(api: httpx.AsyncClient) -> None:
    mine, coach, _, _, _, _ = await _two_kids(api)
    [first] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Noah Kim'")
    quote = await _quote(api, mine, first["id"])
    done = await api.post(
        f"/v1/bookings/{first['id']}/cancel",
        headers=keyed(mine),
        json={"playerIds": [p["playerId"] for p in quote["players"]], "version": quote["version"], "reasonKey": "sick", "note": "Back soon."},
    )
    assert done.status_code == 200, done.text[:300]
    [share] = await db.db.query("SELECT fee_share_cents AS fee FROM bookings WHERE id = $1", [first["id"]])
    obj = await _cancelled(api, mine, first["id"])
    assert (obj["by"], obj["reasonKey"], obj["note"], obj["lateFeeCents"]) == ("family", "sick", "Back soon.", 0)
    assert obj["at"] is not None
    assert (obj["reportedCents"], obj["reportedMethod"]) == (None, None)
    assert (obj["paidPriceCents"], obj["paidCardFeeCents"]) == (5500, share["fee"])
    assert obj["droppedChargeAt"] is None
    assert obj["back"]["totalCents"] == 5500 + share["fee"]
    coach_obj = await _cancelled(api, coach, first["id"])
    assert (coach_obj["by"], coach_obj["reasonKey"]) == ("family", "sick")
    assert (coach_obj["paidPriceCents"], coach_obj["paidCardFeeCents"], coach_obj["droppedChargeAt"]) == (None, None, None)
    assert coach_obj["back"]["totalCents"] == 5500 + share["fee"]


async def test_cancelled_object_for_a_reported_late_cancel(api: httpx.AsyncClient) -> None:
    mine, _, session_id, _, _, _ = await _two_kids(api)
    [noah] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Noah Kim'")
    await db.db.query("UPDATE providers SET venmo_handle = 'dave-kim' WHERE id = (SELECT provider_id FROM bookings WHERE id = $1)", [noah["id"]])
    await db.db.query("UPDATE offerings SET pay_methods = '{card,venmo}' WHERE id = (SELECT offering_id FROM bookings WHERE id = $1)", [noah["id"]])
    await db.db.query("UPDATE bookings SET pay_method = 'venmo', payment_status = 'due', card_timing = NULL WHERE id = $1", [noah["id"]])
    sent = await api.post(f"/v1/bookings/{noah['id']}/mark-sent", headers=keyed(mine), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:300]
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '1 hour' WHERE id = $1", [session_id])
    quote = await _quote(api, mine, noah["id"])
    noah_player = next(p for p in quote["players"] if p["name"] == "Noah Kim")
    done = await api.post(
        f"/v1/bookings/{noah['id']}/cancel",
        headers=keyed(mine),
        json={"playerIds": [noah_player["playerId"]], "version": quote["version"], "reasonKey": "sick"},
    )
    assert done.status_code == 200, done.text[:300]
    obj = await _cancelled(api, mine, noah["id"])
    assert (obj["by"], obj["lateFeeCents"]) == ("family", 2750)
    assert (obj["reportedCents"], obj["reportedMethod"]) == (5500, "venmo")
    assert (obj["paidPriceCents"], obj["paidCardFeeCents"], obj["droppedChargeAt"]) == (None, None, None)
    assert obj["back"]["totalCents"] == 2750
    assert obj["back"]["lines"][0]["way"] == "if_arrived"


async def test_cancelled_object_names_the_dropped_charge(api: httpx.AsyncClient) -> None:
    mine, _, _, noah_id, leo_id, _ = await _two_kids(api)
    [noah] = await db.db.query(
        "SELECT b.id, b.cancel_window_hours AS window, s.starts_at AS starts FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.player_id = $1",
        [noah_id],
    )
    await db.db.query("UPDATE bookings SET pay_method = 'card', card_timing = 'day_before', payment_status = 'due' WHERE id = $1", [noah["id"]])
    [leo] = await db.db.query("SELECT id, provider_id AS provider, booked_by_user_id AS payer FROM bookings WHERE player_id = $1", [leo_id])
    await db.db.query("UPDATE bookings SET pay_method = 'card', card_timing = 'day_before', payment_status = 'charging' WHERE id = $1", [leo["id"]])
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key, charge_at)"
        " VALUES ($1, $2, $3, 'booking', $4, 5500, 'off_session', 'pending', 'dev', $5, now() + interval '2 days')",
        [f"pay_test_{uuid4().hex[:16]}", leo["provider"], leo["payer"], leo["id"], f"drop-{uuid4().hex}"],
    )
    quote = await _quote(api, mine, noah["id"])
    done = await api.post(f"/v1/bookings/{noah['id']}/cancel", headers=keyed(mine), json={"version": quote["version"], "reasonKey": "sick"})
    assert done.status_code == 200, done.text[:300]
    obj = await _cancelled(api, mine, noah["id"])
    assert obj["droppedChargeAt"] is not None
    assert obj["droppedChargeAt"][:16] == (noah["starts"] - timedelta(hours=noah["window"] or 24)).isoformat()[:16]
    assert obj["back"]["lines"][0]["way"] == "nothing"
    leo_quote = await _quote(api, mine, leo["id"])
    leo_done = await api.post(f"/v1/bookings/{leo['id']}/cancel", headers=keyed(mine), json={"version": leo_quote["version"], "reasonKey": "sick"})
    assert leo_done.status_code == 200, leo_done.text[:300]
    leo_obj = await _cancelled(api, mine, leo["id"])
    [dropped] = await db.db.query("SELECT status FROM payments WHERE booking_id = $1 AND mode = 'off_session'", [leo["id"]])
    assert dropped["status"] == "canceled"
    assert leo_obj["droppedChargeAt"] is not None


@pytest.fixture
def chat_stub(monkeypatch: Any) -> list[dict[str, Any]]:
    calls: list[dict[str, Any]] = []

    async def fake_post(t: Any, booking_ids: list[str], reason: dict[str, Any] | None) -> None:
        calls.append({"ids": booking_ids, "reason": reason})

    stub = ModuleType("app.domains.chat.service.family_cancel")
    stub.post_family_cancelled = fake_post  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "app.domains.chat.service.family_cancel", stub)
    return calls


async def test_family_cancel_announces_the_chat_line_once_per_action(api: httpx.AsyncClient, chat_stub: list[dict[str, Any]]) -> None:
    mine, _, _, _, _, _ = await _two_kids(api)
    [first] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Noah Kim'")
    quote = await _quote(api, mine, first["id"])
    done = await api.post(
        f"/v1/bookings/{first['id']}/cancel",
        headers=keyed(mine),
        json={"playerIds": [p["playerId"] for p in quote["players"]], "version": quote["version"], "reasonKey": "sick", "note": "Fever."},
    )
    assert done.status_code == 200, done.text[:300]
    assert len(chat_stub) == 1
    [noah_id] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Noah Kim'")
    [leo_id] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Leo Kim'")
    assert sorted(chat_stub[0]["ids"]) == sorted([noah_id["id"], leo_id["id"]])
    assert chat_stub[0]["reason"] == {"key": "sick", "label": "Sick", "note": "Fever."}


async def test_coach_cancel_announces_no_family_line(api: httpx.AsyncClient, chat_stub: list[dict[str, Any]]) -> None:
    _, coach, _, _, _, _ = await _two_kids(api)
    [first] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Noah Kim'")
    removed = await api.post(f"/v1/bookings/{first['id']}/cancel", headers=keyed(coach), json={"reasonKey": "sick"})
    assert removed.status_code == 200, removed.text[:300]
    assert chat_stub == []


async def test_family_cancel_skips_missing_chat_module_without_an_error(api: httpx.AsyncClient, monkeypatch: Any, caplog: Any) -> None:
    monkeypatch.delitem(sys.modules, "app.domains.chat.service.family_cancel", raising=False)
    monkeypatch.setattr(cancelling, "find_spec", lambda _name: None)
    mine, _, _, _, _, _ = await _two_kids(api)
    [first] = await db.db.query("SELECT id FROM bookings WHERE player_name = 'Noah Kim'")
    quote = await _quote(api, mine, first["id"])
    done = await api.post(f"/v1/bookings/{first['id']}/cancel", headers=keyed(mine), json={"version": quote["version"], "reasonKey": "sick"})
    assert done.status_code == 200, done.text[:300]
    assert [record for record in caplog.records if record.levelno >= logging.ERROR] == []
