import os
from urllib.parse import urlsplit

import httpx
import pytest_asyncio

from app.core import db, settings
from app.domains.accounts.service.accounts import ensure_actor
from app.domains.accounts.service.sessions import create_session as open_session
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


async def test_marked_paid_counts_in_both_money_views(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, headers = await _coach_headers()
    lesson = await world.lesson(coach, methods=["cash"], priceCents=3500, title="Clinic")
    session_id = await _session_id(lesson["offering"]["id"])
    _leo, leo_phone = await _booker(api, "Leo Kim", "usr_retleo1", "+14155550159")
    booked = await api.post("/v1/bookings", headers=leo_phone, json={"sessionId": session_id, "method": "cash"})
    assert booked.status_code == 201, booked.text[:300]
    booking_id = booked.json()["booking"]["id"]
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session_id])
    before = await api.get("/v1/coach/money/summary", headers=headers)
    assert before.status_code == 200, before.text[:200]
    assert before.json()["collectedCents"] == 0
    paid = await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers=headers, json={})
    assert paid.status_code in (200, 201), paid.text[:300]
    summary = (await api.get("/v1/coach/money/summary", headers=headers)).json()
    assert summary["collectedCents"] == 3500
    assert summary["paidOutsideCents"] == 3500
    assert summary["refundedCents"] == 0
    paid_outside = next(r for r in summary["rows"] if r["type"] == "paid_outside")
    assert paid_outside["amountCents"] == 3500
    [month_row] = await db.db.query("SELECT to_char(now() AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM') AS m")
    month = (await api.get(f"/v1/coach/money/months/{month_row['m']}", headers=headers)).json()
    assert month["collectedCents"] == 3500
    assert month["paidOutsideCents"] == 3500
    assert [r["detail"] for r in month["rows"]] == [r["detail"] for r in summary["rows"]]


async def test_refunds_show_only_in_period_with_fee_inside(api: httpx.AsyncClient, database: db.Db) -> None:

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
        await story_people.card_coach(api)
        teacher = await story_people.teacher("Alex Rivera")
        lesson = await world.lesson(teacher, priceCents=4000, methods=["card"], cardTiming="at_booking")
        session_id = await _session_id(lesson["offering"]["id"])
        coach_session = await open_session(db.db, teacher["userId"], "app")
        headers = {"authorization": f"Bearer {coach_session['token']}"}
        _maya, maya_phone = await _booker(api, "Maya Retest", "usr_retmaya2", "+14155550158")
    finally:
        settings.override(None)
    booked = await api.post("/v1/bookings", headers=maya_phone, json={"sessionId": session_id, "method": "card"})
    assert booked.status_code == 201, booked.text[:300]
    await story_people.pay_checkout(api, booked.json()["checkoutUrl"])
    cancelled = await api.post(f"/v1/bookings/{booked.json()['booking']['id']}/cancel", headers=maya_phone, json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:300]
    summary = (await api.get("/v1/coach/money/summary", headers=headers)).json()
    refund = next(r for r in summary["rows"] if r["type"] == "refund")
    assert summary["refundedCents"] == 4000
    assert refund["amountCents"] == -4000
    assert refund["detail"].startswith("Refunded $41.")
    assert "card fee" in refund["detail"]
    await db.db.query("UPDATE payments SET paid_at = now() - interval '40 days', created_at = now() - interval '40 days'")
    await db.db.query("UPDATE payment_refunds SET refunded_at = now() - interval '40 days'")
    old = (await api.get("/v1/coach/money/summary", headers=headers)).json()
    assert old["collectedCents"] == 0
    assert old["refundedCents"] == 0
    assert old["rows"] == []


async def test_raising_capacity_offers_the_spot_and_tells_them(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, headers = await _coach_headers()
    lesson = await world.lesson(coach, methods=["cash"], priceCents=3500, capacity=1, title="Clinic")
    session_id = await _session_id(lesson["offering"]["id"])
    _maya, maya_phone = await _booker(api, "Maya Chen", "usr_retmaya3", "+14155550157")
    _ava, ava_phone = await _booker(api, "Ava Patel", "usr_retava3", "+14155550156")
    first = await api.post("/v1/bookings", headers=maya_phone, json={"sessionId": session_id, "method": "cash"})
    assert first.status_code == 201, first.text[:300]
    waiting = await api.post("/v1/bookings", headers=ava_phone, json={"sessionId": session_id, "method": "cash"})
    assert waiting.status_code == 201, waiting.text[:300]
    assert waiting.json()["booking"]["status"] == "waitlisted"
    preview = await api.post(f"/v1/coach/sessions/{session_id}/update-preview", headers=headers, json={"capacity": 2})
    assert preview.status_code == 200, preview.text[:200]
    assert preview.json() == {"names": ["Ava Patel"], "text": "Ava Patel is on the waitlist and will get this spot for $35."}
    [booking] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [waiting.json()["booking"]["id"]])
    assert booking["status"] == "waitlisted"
    [_maya_user] = await db.db.query("SELECT id FROM users WHERE display_name = 'Maya Chen'")
    [_ava_user] = await db.db.query("SELECT id FROM users WHERE display_name = 'Ava Patel'")
    assert await db.db.query("SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'waitlist.confirmed'", [_ava_user["id"]]) == []
    down = await api.post(f"/v1/coach/sessions/{session_id}/update-preview", headers=headers, json={"capacity": 1})
    assert down.json() == {"names": [], "text": None}
    saved = await api.patch(f"/v1/coach/sessions/{session_id}", headers=headers, json={"capacity": 2})
    assert saved.status_code == 200, saved.text[:300]
    [booking] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [waiting.json()["booking"]["id"]])
    assert booking["status"] == "offered"
    [note] = await db.db.query("SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'waitlist.offered'", [_ava_user["id"]])
    assert note["title"] == "A spot opened in Clinic"
    assert note["body"].startswith("Ava Patel · ")
    assert "Take it by " in note["body"]
    assert _maya_user


async def test_camp_capacity_raise_offers_waitlist_with_notice(api: httpx.AsyncClient, database: db.Db) -> None:
    _coach, headers = await _coach_headers()
    camp = await story_people.make_camp(
        api, headers, ["cash"], options=[{"label": "Mon–Wed", "priceCents": 27000}], audience="adults", days=14, capacity=1, title="Junior Camp"
    )
    leo, leo_phone = await _booker(api, "Leo Kim", "usr_retleo4", "+14155550155")
    ava, ava_phone = await _booker(api, "Ava Patel", "usr_retava4", "+14155550154")
    [leo_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [leo["userId"]])
    [ava_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [ava["userId"]])
    first = await api.post(
        f"/v1/events/{camp['event_id']}/registrations",
        headers=leo_phone,
        json={"optionId": camp["option_id"], "playerId": leo_player["id"], "photoConsent": True, "method": "cash"},
    )
    assert first.status_code == 201, first.text[:300]
    waiting = await api.post(
        f"/v1/events/{camp['event_id']}/registrations",
        headers=ava_phone,
        json={"optionId": camp["option_id"], "playerId": ava_player["id"], "photoConsent": True, "method": "cash"},
    )
    assert waiting.status_code == 201, waiting.text[:300]
    assert waiting.json()["registration"]["status"] == "waitlisted"
    preview = await api.post(f"/v1/host/events/{camp['event_id']}/update-preview", headers=headers, json={"capacity": 2})
    assert preview.status_code == 200, preview.text[:200]
    assert preview.json() == {"names": [], "text": None}
    saved = await api.patch(f"/v1/host/events/{camp['event_id']}", headers=headers, json={"capacity": 2})
    assert saved.status_code == 200, saved.text[:300]
    [_ava_user] = await db.db.query("SELECT id FROM users WHERE display_name = 'Ava Patel'")
    [ava_reg] = await db.db.query("SELECT status FROM event_registrations WHERE event_id = $1 AND player_id = $2", [camp["event_id"], ava_player["id"]])
    assert ava_reg["status"] == "invited"
    [note] = await db.db.query("SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'event.waitlist_offered'", [_ava_user["id"]])
    assert note["title"] == "A spot opened: Junior Camp"
    assert note["body"].startswith("Ava Patel · ")
    assert "$270. Sign up by " in note["body"]


async def test_camp_capacity_raise_offers_waitlist_instead_of_admitting(api: httpx.AsyncClient, database: db.Db) -> None:
    _coach, headers = await _coach_headers()
    camp = await story_people.make_camp(
        api, headers, ["cash"], options=[{"label": "Mon–Wed", "priceCents": 27000}], audience="adults", days=14, capacity=1, title="Junior Camp"
    )
    leo, leo_phone = await _booker(api, "Leo Kim", "usr_retleo5", "+14155550153")
    ava, ava_phone = await _booker(api, "Ava Patel", "usr_retava5", "+14155550152")
    [leo_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [leo["userId"]])
    [ava_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [ava["userId"]])
    for phone, player_id in [(leo_phone, leo_player["id"]), (ava_phone, ava_player["id"])]:
        made = await api.post(
            f"/v1/events/{camp['event_id']}/registrations",
            headers=phone,
            json={"optionId": camp["option_id"], "playerId": player_id, "photoConsent": True, "method": "cash"},
        )
        assert made.status_code == 201, made.text[:300]
    listed = await api.get("/v1/coach/clients", headers=headers)
    assert listed.status_code == 200, listed.text[:200]
    assert [s["playerName"] for s in listed.json()["items"]] == ["Leo Kim"]
    saved = await api.patch(f"/v1/host/events/{camp['event_id']}", headers=headers, json={"capacity": 2})
    assert saved.status_code == 200, saved.text[:300]
    [ava_reg] = await db.db.query("SELECT status FROM event_registrations WHERE event_id = $1 AND player_id = $2", [camp["event_id"], ava_player["id"]])
    assert ava_reg["status"] == "invited"
    listed = await api.get("/v1/coach/clients", headers=headers)
    assert [s["playerName"] for s in listed.json()["items"]] == ["Leo Kim"]


async def test_tournament_remove_and_withdraw_actions(api: httpx.AsyncClient, database: db.Db) -> None:
    _coach, headers = await _coach_headers()
    _cohost, cohost_headers = await _coach_headers("Coach Sam")
    [cohost] = await db.db.query("SELECT id AS user_id FROM users WHERE display_name = 'Coach Sam'")
    start = world.in_days(14)
    end = world.in_days(16)
    created = await api.post(
        "/v1/host/events",
        headers=headers,
        json={
            "kind": "match",
            "locationName": "Central Park Courts",
            "title": "Fremont Open",
            "audience": "adults",
            "capacity": 16,
            "methods": [],
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "options": [{"label": "Open singles", "priceCents": 0, "capacity": 16, "division": {"format": "singles", "gender": "open"}}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=headers, json={})
    assert published.status_code in (200, 201), published.text[:200]
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=headers)).json()
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=headers, json={"userId": cohost["user_id"]})
    assert invited.status_code in (200, 201), invited.text[:200]
    answered = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=cohost_headers, json={"accept": True})
    assert answered.status_code in (200, 204), answered.text[:200]
    leo, leo_phone = await _booker(api, "Leo Kim", "usr_retleo6", "+14155550151")
    [leo_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [leo["userId"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=leo_phone,
        json={"optionId": detail["options"][0]["id"], "playerId": leo_player["id"], "photoConsent": True},
    )
    assert signed.status_code == 201, signed.text[:300]
    own = await api.get(f"/v1/host/events/{event_id}/registrations", headers=headers)
    assert own.status_code == 200, own.text[:200]
    assert own.json()["items"][0]["actions"]["remove"] is True
    assert own.json()["items"][0]["actions"]["withdraw"] is False
    theirs = await api.get(f"/v1/host/events/{event_id}/registrations", headers=cohost_headers)
    assert theirs.json()["items"][0]["actions"]["remove"] is False
    assert theirs.json()["items"][0]["actions"]["withdraw"] is True


async def test_add_student_offered_only_with_room_before_start(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, headers = await _coach_headers()
    weekday = world.api_weekday(world.in_days(2))
    lesson = await world.lesson(coach, capacity=1, title="Weekly private", kind="private", methods=["cash"], priceCents=3500, repeatWeekdays=[weekday])
    [weekly, *_] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    gotten = await api.get(f"/v1/coach/sessions/{weekly['id']}", headers=headers)
    assert gotten.status_code == 200, gotten.text[:200]
    assert gotten.json()["actions"]["addStudent"] is True
    assert gotten.json()["actions"]["addEveryWeek"] is True
    _maya, maya_phone = await _booker(api, "Maya Chen", "usr_retmaya7", "+14155550150")
    booked = await api.post("/v1/bookings", headers=maya_phone, json={"sessionId": weekly["id"], "method": "cash"})
    assert booked.status_code == 201, booked.text[:300]
    gotten = await api.get(f"/v1/coach/sessions/{weekly['id']}", headers=headers)
    assert gotten.json()["actions"]["addStudent"] is False
    later = await world.lesson(coach, capacity=4, title="Clinic", startTime="08:00")
    [later_id, *_] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [later["offering"]["id"]])
    await story_people.ended(later_id["id"])
    gotten = await api.get(f"/v1/coach/sessions/{later_id['id']}", headers=headers)
    assert gotten.json()["actions"]["addStudent"] is False
