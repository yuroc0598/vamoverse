from typing import Any
from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.service.roster_questions import admit_texts
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _class(api: httpx.AsyncClient) -> tuple[dict, dict[str, str], dict[str, str], str, str]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    junior = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    lesson = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], audience="juniors", startTime="18:00")
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    mine = await on_the_phone(parent)
    made = await api.post(
        "/v1/bookings",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={"sessionId": rows[0]["id"], "playerIds": [junior["id"]], "method": "cash"},
    )
    assert made.status_code == 201, made.text[:300]
    return teacher, await on_the_phone(teacher), mine, rows[0]["id"], made.json()["booking"]["id"]


async def test_started_booking_keeps_quote_and_terms(api: httpx.AsyncClient) -> None:
    _, _, mine, session_id, booking_id = await _class(api)
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '10 minutes', ends_at = now() + interval '50 minutes' WHERE id = $1", [session_id])
    seen = await api.get(f"/v1/bookings/{booking_id}", headers=mine)
    assert seen.status_code == 200, seen.text[:200]
    body = seen.json()
    assert body["cancelQuote"] is not None
    assert (body["cancelQuote"]["players"][0]["money"]["started"], body["cancelTerms"]["started"]) == (True, True)
    refused = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(mine), json={"reasonKey": "sick"})
    assert refused.status_code == 409, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] == "session_started"


async def test_roster_row_carries_the_cancel_reason(api: httpx.AsyncClient) -> None:
    _, coach_headers, mine, session_id, booking_id = await _class(api)
    cancelled = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(mine), json={"reasonKey": "sick", "note": "Back next Tuesday."})
    assert cancelled.status_code == 200, cancelled.text[:300]
    roster = await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=coach_headers)
    assert roster.status_code == 200, roster.text[:300]
    [row] = [r for r in roster.json()["items"] if r["bookingId"] == booking_id]
    assert (row["cancelReasonKey"], row["cancelNote"]) == ("sick", "Back next Tuesday.")


async def test_coach_day_shows_the_cancel_reason(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, session_id, booking_id = await _class(api)
    [day] = await db.db.query(
        "SELECT (s.starts_at AT TIME ZONE p.timezone)::date::text AS day FROM sessions s JOIN providers p ON p.id = s.provider_id WHERE s.id = $1",
        [session_id],
    )
    cancelled = await api.post(
        f"/v1/coach/sessions/{session_id}/cancel", headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"}
    )
    assert cancelled.status_code == 200, cancelled.text[:300]
    days = await api.get("/v1/coach/calendar/days", headers=coach_headers, params={"from": day["day"], "to": day["day"]})
    assert days.status_code == 200, days.text[:300]
    items = [i for d in days.json()["days"] for i in d["items"] if d["date"] == day["day"]]
    [entry] = [i for i in items if i["link"].get("sessionId") == session_id]
    assert entry["cancelReason"] == {"key": "weather", "label": "Weather"}
    assert booking_id


async def test_remove_question_names_the_card_refund_and_the_waiter(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2015)
    kate = await world.junior(parent, "Kate Kim", 2014)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], kate["id"]]])
    lesson = await world.lesson(teacher, kind="group", capacity=1, priceCents=4000, methods=["cash"], audience="juniors", startTime="18:00")
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    session_id = row["id"]
    mine = await on_the_phone(parent)
    first = await api.post(
        "/v1/bookings", headers={**keyed(mine), "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id, "playerIds": [noah["id"]], "method": "cash"}
    )
    assert first.status_code == 201, first.text[:300]
    booking_id = first.json()["booking"]["id"]
    second = await api.post(
        "/v1/bookings",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "waitlistPlayerIds": [kate["id"]], "method": "cash"},
    )
    assert second.status_code == 201, second.text[:300]
    assert second.json()["waitlisted"][0]["status"] == "waitlisted"
    await db.db.query(
        "UPDATE bookings SET payment_status = 'paid', pay_method = 'card', card_timing = 'at_booking', fee_share_cents = 151 WHERE id = $1", [booking_id]
    )
    coach_headers = await on_the_phone(teacher)
    roster = await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=coach_headers)
    assert roster.status_code == 200, roster.text[:300]
    [entry] = [r for r in roster.json()["items"] if r["bookingId"] == booking_id]
    assert entry["removeConfirm"] == "Dave is told and gets $41.51 back on their card ($40 + $1.51 card fee). Kate, who is waiting, is offered the spot."
    assert entry["removeTitle"].startswith("Remove Noah from Clinic on ") and entry["removeTitle"].endswith("?")


def test_admit_title_and_offer_clause() -> None:
    row: Any = {"bookingId": "bkg_maya", "playerName": "Maya Chen"}
    session: Any = {"title": "Saturday Match Play", "capacity": 8, "seatsTaken": 7, "priceCents": 4000}
    texts = admit_texts(row, session, "Kate")
    assert texts["admitTitle"] == "Admit Maya?"
    assert texts["admitConfirm"] == "7 of 8 are booked, and Kate’s offer stays open. That makes 8 players, and Maya will be asked to pay $40."
    assert admit_texts(None, session) == {"admitLabel": None, "admitTitle": None, "admitConfirm": None}


async def test_remove_question_offers_a_freed_lesson_spot(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2015)
    kate = await world.junior(parent, "Kate Kim", 2014)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], kate["id"]]])
    lesson = await world.lesson(teacher, kind="group", capacity=1, priceCents=4000, methods=["venmo"], audience="juniors", startTime="18:00")
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    session_id = row["id"]
    mine = await on_the_phone(parent)
    first = await api.post(
        "/v1/bookings", headers={**keyed(mine), "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id, "playerIds": [noah["id"]], "method": "venmo"}
    )
    assert first.status_code == 201, first.text[:300]
    booking_id = first.json()["booking"]["id"]
    second = await api.post(
        "/v1/bookings",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "waitlistPlayerIds": [kate["id"]], "method": "venmo"},
    )
    assert second.status_code == 201, second.text[:300]
    assert second.json()["waitlisted"][0]["status"] == "waitlisted"
    coach_headers = await on_the_phone(teacher)
    roster = await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=coach_headers)
    assert roster.status_code == 200, roster.text[:300]
    [entry] = [r for r in roster.json()["items"] if r["bookingId"] == booking_id]
    assert entry["removeConfirm"] is not None and "gets the spot" not in entry["removeConfirm"]
    assert entry["removeConfirm"].endswith("Kate Kim, who is waiting, is offered the spot.")


async def test_cancelled_object_names_the_coach_for_a_session_cancel(api: httpx.AsyncClient) -> None:
    _, coach_headers, mine, session_id, booking_id = await _class(api)
    cancelled = await api.post(
        f"/v1/coach/sessions/{session_id}/cancel", headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"}
    )
    assert cancelled.status_code == 200, cancelled.text[:300]
    seen = await api.get(f"/v1/bookings/{booking_id}", headers=mine)
    assert seen.status_code == 200, seen.text[:200]
    obj = seen.json()["cancelled"]
    assert (obj["by"], obj["reasonKey"], obj["lateFeeCents"]) == ("coach", "weather", 0)
    assert obj["at"] is not None
