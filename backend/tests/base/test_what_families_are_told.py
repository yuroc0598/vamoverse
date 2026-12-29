import os
import re
from datetime import date
from urllib.parse import urlsplit

import httpx
import pytest_asyncio

from app.core import db, settings
from app.domains.accounts.service.accounts import ensure_actor
from app.domains.accounts.service.sessions import create_session as open_session
from app.domains.bookings.service.checkout import card_setup_text
from app.domains.bookings.service.records import require_booking
from app.domains.schedule.service.sessions import require_session
from app.main import app
from tests import world
from tests.coverage import recorded
from tests.stories import people as story_people
from tests.stories.conftest import Client as KeyedClient


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with KeyedClient(transport=transport, base_url="http://test") as client:
        yield client


async def _coach_headers(name: str = "Alex Rivera") -> tuple[dict, dict]:
    coach = await world.coach(name)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    session = await open_session(db.db, coach["userId"], "app")
    return coach, {"authorization": f"Bearer {session['token']}"}


async def _booker(api: httpx.AsyncClient, name: str, user_id: str, phone: str) -> tuple[dict, dict]:
    made = await ensure_actor(db.db, {"id": user_id, "email": f"{user_id}@example.com", "name": name})
    await db.db.query(
        "UPDATE users SET phone = $2, phone_verified_at = now(), adult_confirmed_at = now(), password_set_at = now() WHERE id = $1",
        [made["userId"], phone],
    )
    first = await open_session(db.db, made["userId"], "app")
    onboarded = await api.post(
        "/v1/me/onboarding",
        headers={"authorization": f"Bearer {first['token']}"},
        json={"displayName": name, "adult": True, "playsTennis": True, "level": {"tier": "intermediate"}},
    )
    assert onboarded.status_code in (200, 201), onboarded.text[:200]
    await db.db.query("UPDATE users SET onboarded_at = now() WHERE id = $1", [made["userId"]])
    session = await open_session(db.db, made["userId"], "app")
    return made, {"authorization": f"Bearer {session['token']}"}


async def _session_id(offering_id: str, index: int = 0) -> str:
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [offering_id])
    return rows[index]["id"]


async def test_time_change_and_dropped_pay_method_reach_the_family_as_one_notice(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, headers = await _coach_headers()
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [coach["providerId"]])
    start = world.in_days(3)
    weekday = world.api_weekday(world.in_days(3))
    series = await world.lesson(
        coach,
        title="Junior Squad",
        capacity=6,
        methods=["cash", "venmo"],
        priceCents=4000,
        startDate=start,
        startTime="10:00",
        repeatWeekdays=[weekday],
        endDate=world.in_days(30),
    )
    session_id = await _session_id(series["offering"]["id"])
    _nina, nina_phone = await _booker(api, "Nina Lopez", "usr_finina1", "+14155550149")
    booked = await api.post("/v1/bookings", headers=nina_phone, json={"sessionId": session_id, "method": "venmo"})
    assert booked.status_code == 201, booked.text[:300]
    booking_id = booked.json()["booking"]["id"]
    moved = await api.post(f"/v1/coach/offerings/{series['offering']['id']}/move", headers=headers, json={"startTime": "09:00", "methods": ["cash"]})
    assert moved.status_code in (200, 201), moved.text[:300]
    [_nina_user] = await db.db.query("SELECT id FROM users WHERE display_name = 'Nina Lopez'")
    [told] = await db.db.query("SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'session.moved'", [_nina_user["id"]])
    days = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]
    assert told["title"] == f"Your group lessons with Alex Rivera are now on {days[weekday]} at 9 AM."
    assert "Alex no longer takes Venmo, so pay in cash." in told["body"]
    assert told["body"].endswith("Can’t make it? Cancel free from your booking.")
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=nina_phone)).json()
    assert detail["changeMethod"]["title"] == "How will you pay?"
    assert [o["method"] for o in detail["changeMethod"]["options"]] == ["cash"]
    changed = await api.put(f"/v1/bookings/{booking_id}/pay-method", headers=nina_phone, json={"method": "cash"})
    assert changed.status_code in (200, 201), changed.text[:300]
    assert changed.json()["message"] == "You’ll pay by Cash."
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=nina_phone)).json()
    assert detail["changeMethod"] is None


async def test_cancelled_camp_shows_the_check_then_yes_tells_the_family(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, headers = await _coach_headers()
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [coach["providerId"]])
    start = world.in_days(20)
    end = world.in_days(22)
    created = await api.post(
        "/v1/host/events",
        headers=headers,
        json={
            "title": "Junior Camp",
            "audience": "adults",
            "locationName": "Central Park Courts",
            "methods": ["venmo"],
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "options": [{"label": "Whole camp", "priceCents": 37500}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=headers, json={})).status_code in (200, 201)
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=headers)).json()
    dave, dave_phone = await _booker(api, "Dave Kim", "usr_findave2", "+14155550148")
    [dave_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [dave["userId"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=dave_phone,
        json={"optionId": detail["options"][0]["id"], "playerId": dave_player["id"], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code == 201, signed.text[:300]
    registration_id = signed.json()["registration"]["id"]
    marked = await api.post(f"/v1/registrations/{registration_id}/mark-sent", headers=dave_phone, json={"method": "venmo"})
    assert marked.status_code in (200, 201), marked.text[:300]
    cancelled = await api.post(f"/v1/registrations/{registration_id}/cancel", headers=dave_phone, json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:300]
    [check_note] = await db.db.query("SELECT kind, title, body FROM notifications WHERE user_id = $1 AND kind = 'payment.claim_check'", [coach["userId"]])
    assert check_note["title"] == "Dave Kim cancelled their Junior Camp sign-up"
    assert check_note["body"] == "Dave says they sent $375 by Venmo. Answer on Money."
    page = (await api.get(f"/v1/registrations/{registration_id}", headers=dave_phone)).json()
    assert page["claimState"]["text"] == "Alex is checking that your $375 arrived. If it did, Alex sends it back by Venmo."
    assert page["claimState"]["messageLabel"] is None
    summary = (await api.get("/v1/coach/money/summary", headers=headers)).json()
    [check] = summary["claimChecks"]["rows"]
    answered = await api.post(f"/v1/coach/money/checks/{check['id']}/answer", headers=headers, json={"got": True})
    assert answered.status_code in (200, 201), answered.text[:300]
    [got] = await db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.received'", [dave["userId"]])
    assert got["body"] == "Alex got your $375 and will send it back by Venmo."


async def test_after_no_the_page_explains_and_offers_to_message(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, headers = await _coach_headers()
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [coach["providerId"]])
    day = world.in_days(5)
    lesson = await world.lesson(coach, title="Clinic", capacity=4, methods=["venmo"], priceCents=4000, startDate=day)
    session_id = await _session_id(lesson["offering"]["id"])
    maya, maya_phone = await _booker(api, "Maya Chen", "usr_finmaya3", "+14155550147")
    booked = await api.post("/v1/bookings", headers=maya_phone, json={"sessionId": session_id, "method": "venmo"})
    assert booked.status_code == 201, booked.text[:300]
    booking_id = booked.json()["booking"]["id"]
    assert (await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=maya_phone, json={"method": "venmo"})).status_code in (200, 201)
    assert (await api.post(f"/v1/bookings/{booking_id}/cancel", headers=maya_phone, json={})).status_code in (200, 201)
    [check] = await db.db.query("SELECT id FROM claim_checks WHERE booking_id = $1 AND answered_at IS NULL", [booking_id])
    denied = await api.post(f"/v1/coach/money/checks/{check['id']}/answer", headers=headers, json={"got": False})
    assert denied.status_code in (200, 201), denied.text[:300]
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=maya_phone)).json()
    assert detail["claimState"]["text"] == "Alex didn’t get your $40, so there’s nothing to send back. If you did send it, message Alex."
    assert detail["claimState"]["messageLabel"] == "Message Alex"
    assert detail["claimState"]["providerId"] == coach["providerId"]
    assert maya


async def test_cancelled_date_in_the_series_says_why(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, headers = await _coach_headers()
    start = world.in_days(3)
    weekday = world.api_weekday(world.in_days(3))
    series = await world.lesson(
        coach,
        title="Clinic",
        capacity=6,
        methods=["cash"],
        priceCents=3000,
        startDate=start,
        startTime="17:00",
        repeatWeekdays=[weekday],
        endDate=world.in_days(30),
    )
    ids = [await _session_id(series["offering"]["id"], i) for i in range(3)]
    cancelled = await api.post(f"/v1/coach/sessions/{ids[1]}/cancel", headers=headers, json={"reason": "Court closed for maintenance"})
    assert cancelled.status_code in (200, 201), cancelled.text[:300]
    _maya, maya_phone = await _booker(api, "Maya Chen", "usr_finmaya4", "+14155550146")
    booked = await api.post("/v1/bookings", headers=maya_phone, json={"sessionId": ids[2], "method": "cash"})
    assert booked.status_code == 201, booked.text[:300]
    offering = (await api.get(f"/v1/coach/offerings/{series['offering']['id']}", headers=headers)).json()
    assert any(re.search(r" · cancelled · Court closed for maintenance$", g["text"]) for g in offering["gaps"])


async def test_save_card_page_lists_charge_dates(api: httpx.AsyncClient, database: db.Db) -> None:

    host = urlsplit(os.environ["DATABASE_URL"]).hostname or "127.0.0.1"
    port = urlsplit(os.environ["DATABASE_URL"]).port or 5432
    settings.override(
        {
            "VAMO_FIXTURE_OTP_CODE": "452683",
            "VAMO_FIXTURE_OPT_IN": "self-play",
            "NODE_ENV": "test",
            "VAMO_FIXTURE_EGRESS": "allowlisted-policy",
            "VAMO_FIXTURE_DISPOSABLE_DB": f"{host}:{port}",
            "PUSH_MODE": "off",
            "LOG_SINK": "off",
        }
    )
    try:
        await story_people.card_coach(api, "Alex Rivera")
        teacher = await story_people.teacher("Alex Rivera")
        start = world.in_days(4)
        weekday = world.api_weekday(world.in_days(4))
        _dave, dave_phone = await _booker(api, "Dave Kim", "usr_findave5", "+14155550144")
        added = await api.post(
            "/v1/players",
            headers=dave_phone,
            json={
                "displayName": "Leo Kim",
                "birthDate": f"{date.fromisoformat(world.in_days(0)).year - 12}-03-01",
                "guardianConsent": True,
                "level": {"tier": "green_ball"},
            },
        )
        assert added.status_code == 201, added.text[:200]
        leo_id = added.json()["id"] if "id" in added.json() else added.json()["player"]["id"]
        [code] = await db.db.query("SELECT invite_code AS code FROM providers WHERE user_id = $1", [teacher["userId"]])
        joined = await api.post("/v1/me/coaches", headers=dave_phone, json={"code": code["code"], "playerId": leo_id})
        assert joined.status_code in (200, 201), joined.text[:200]
        created = await world.lesson(
            teacher,
            kind="private",
            title="Private lesson",
            capacity=1,
            priceCents=9000,
            methods=["card"],
            cardTiming="at_booking",
            startDate=start,
            startTime="19:00",
            durationMinutes=60,
            repeatWeekdays=[weekday],
            endDate=world.in_days(25),
            forPlayerId=leo_id,
        )
    finally:
        settings.override(None)
    [first_booking] = await db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at LIMIT 1",
        [created["offering"]["id"]],
    )
    booking = await require_booking(db.db, first_booking["id"])
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '5 hours', ends_at = now() + interval '6 hours' WHERE id = $1", [booking["sessionId"]])
    session = await require_session(db.db, booking["sessionId"])
    text = await card_setup_text(db.db, {**booking, "cardTiming": "day_before"}, session)
    wanted = (
        r"^Save your card\. Nothing is charged now\. \$93(\.00)? \(\$90 \+ \$3 card fee\)"
        r" is charged the day before each lesson \([A-Z][a-z]{2} [0-9]{1,2}.*\)\.$"
    )
    assert re.match(wanted, text)
    booking_rows = await db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at OFFSET 1",
        [created["offering"]["id"]],
    )
    await db.db.query("UPDATE bookings SET status = 'declined' WHERE id = ANY($1)", [[r["id"] for r in booking_rows]])
    picker = (await api.get(f"/v1/bookings/{first_booking['id']}", headers=dave_phone)).json()["invite"]["payOptions"]
    assert next(o for o in picker if o["method"] == "card")["timingText"] == "Charged now"


async def test_free_cancel_of_a_moved_lesson_tells_the_coach_why(api: httpx.AsyncClient, database: db.Db) -> None:

    host = urlsplit(os.environ["DATABASE_URL"]).hostname or "127.0.0.1"
    port = urlsplit(os.environ["DATABASE_URL"]).port or 5432
    settings.override(
        {
            "VAMO_FIXTURE_OTP_CODE": "452683",
            "VAMO_FIXTURE_OPT_IN": "self-play",
            "NODE_ENV": "test",
            "VAMO_FIXTURE_EGRESS": "allowlisted-policy",
            "VAMO_FIXTURE_DISPOSABLE_DB": f"{host}:{port}",
            "PUSH_MODE": "off",
            "LOG_SINK": "off",
        }
    )
    try:
        await story_people.card_coach(api, "Alex Rivera")
        teacher = await story_people.teacher("Alex Rivera")
        lesson = await world.lesson(teacher, priceCents=4000, methods=["card"])
        session_id = await _session_id(lesson["offering"]["id"])
        coach_session = await open_session(db.db, teacher["userId"], "app")
        coach_headers = {"authorization": f"Bearer {coach_session['token']}"}
        _mia, mia_phone = await _booker(api, "Mia Kim", "usr_finmia6", "+14155550145")
    finally:
        settings.override(None)
    booked = await api.post("/v1/bookings", headers=mia_phone, json={"sessionId": session_id, "method": "card"})
    assert booked.status_code == 201, booked.text[:300]
    await story_people.pay_checkout(api, booked.json()["checkoutUrl"])
    moved = await api.post(
        f"/v1/coach/sessions/{session_id}/move",
        headers=coach_headers,
        json={"date": world.in_days(5), "startTime": "10:00"},
    )
    assert moved.status_code in (200, 201), moved.text[:300]
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1", [session_id])
    cancelled = await api.post(f"/v1/bookings/{booked.json()['booking']['id']}/cancel", headers=mia_phone, json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:300]
    [note] = await db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'booking.cancelled'", [teacher["userId"]])
    assert re.search(r"\. Free because you moved it; \$41\.51 refunded to Mia’s card\.$", note["body"])
