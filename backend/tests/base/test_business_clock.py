import os
from datetime import date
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

FIXTURE_NOW = "2026-12-01T00:25:00.000Z"


def _fixture_env() -> dict[str, str]:
    host = urlsplit(os.environ["DATABASE_URL"]).hostname or "127.0.0.1"
    port = urlsplit(os.environ["DATABASE_URL"]).port or 5432
    return {
        "VAMO_FIXTURE_OPT_IN": "self-play",
        "NODE_ENV": "test",
        "VAMO_FIXTURE_EGRESS": "allowlisted-policy",
        "VAMO_FIXTURE_DISPOSABLE_DB": f"{host}:{port}",
        "PUSH_MODE": "off",
        "LOG_SINK": "off",
        "VAMO_FIXTURE_OTP_CODE": "452683",
        "VAMO_FIXTURE_BUSINESS_NOW": FIXTURE_NOW,
    }


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with KeyedClient(transport=transport, base_url="http://test") as client:
        yield client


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


async def _nov30_session(api: httpx.AsyncClient, coach: dict, maya_phone: dict) -> str:
    lesson = await world.lesson(coach, kind="private", title="Nov 30 private", capacity=1, startTime="17:00", startDate="2026-12-02")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    booked = await api.post("/v1/bookings", headers=maya_phone, json={"sessionId": session["id"], "method": "venmo"})
    assert booked.status_code == 201, booked.text[:300]
    await db.db.query(
        "UPDATE sessions SET starts_at = ('2026-11-30 17:00'::timestamp AT TIME ZONE 'America/Los_Angeles'),"
        " ends_at = ('2026-11-30 18:00'::timestamp AT TIME ZONE 'America/Los_Angeles') WHERE id = $1",
        [session["id"]],
    )
    return session["id"]


async def test_session_read_reports_fixture_future_as_upcoming_not_ended(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        coach = await world.coach()
        await db.db.query("UPDATE providers SET venmo_handle = 'alex-rivera', safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
        coach_session = await open_session(db.db, coach["userId"], "app")
        coach_headers = {"authorization": f"Bearer {coach_session['token']}"}
        _maya, maya_phone = await _booker(api, "Maya Chen", "usr_bclock1", "+14155550161")
        session_id = await _nov30_session(api, coach, maya_phone)
        read = await api.get(f"/v1/coach/sessions/{session_id}", headers=coach_headers)
        assert read.status_code == 200, read.text[:200]
        body = read.json()
        assert body["ended"] is False
        assert body["started"] is False
        assert body["actions"]["cancel"] is True
        assert body["actions"]["change"] is True
    finally:
        settings.override(None)


async def test_roster_offers_no_attendance_on_fixture_future(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        coach = await world.coach()
        await db.db.query("UPDATE providers SET venmo_handle = 'alex-rivera', safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
        coach_session = await open_session(db.db, coach["userId"], "app")
        coach_headers = {"authorization": f"Bearer {coach_session['token']}"}
        _maya, maya_phone = await _booker(api, "Maya Chen", "usr_bclock2", "+14155550162")
        session_id = await _nov30_session(api, coach, maya_phone)
        roster = await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=coach_headers)
        assert roster.status_code == 200, roster.text[:200]
        [row] = roster.json()["items"]
        assert row["status"] == "confirmed"
        assert row["actions"]["attendance"] is False
        assert row["actions"]["remove"] is True
    finally:
        settings.override(None)


async def test_roster_carries_the_guardian_name_on_junior_rows(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        await story_people.card_coach(api)
        teacher = await story_people.teacher("Alex Rivera")
        coach_session = await open_session(db.db, teacher["userId"], "app")
        coach_headers = {"authorization": f"Bearer {coach_session['token']}"}
        dave, dave_phone = await _booker(api, "Dave Kim", "usr_bclock3", "+14155550163")
        year = date.fromisoformat(world.in_days(0)).year
        added = await api.post(
            "/v1/players",
            headers=dave_phone,
            json={"displayName": "Mia Kim", "birthDate": f"{year - 11}-03-01", "guardianConsent": True, "level": {"tier": "green_ball"}},
        )
        assert added.status_code == 201, added.text[:200]
        mia_id = added.json()["id"] if "id" in added.json() else added.json()["player"]["id"]
        lesson = await world.lesson(
            teacher,
            title="Junior group",
            kind="group",
            audience="juniors",
            capacity=4,
            methods=["venmo"],
            priceCents=2500,
            startTime="17:00",
            startDate="2026-12-02",
        )
        [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
        booked = await api.post("/v1/bookings", headers=dave_phone, json={"sessionId": session["id"], "playerIds": [mia_id], "method": "venmo"})
        assert booked.status_code == 201, booked.text[:300]
        roster = await api.get(f"/v1/coach/sessions/{session['id']}/roster", headers=coach_headers)
        assert roster.status_code == 200, roster.text[:200]
        [row] = roster.json()["items"]
        assert row["playerName"] == "Mia Kim"
        assert row["junior"] is True
        assert row["guardianName"] == "Dave Kim"
        assert dave
    finally:
        settings.override(None)


async def test_mine_splits_upcoming_past_at_the_fixture_instant(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        coach = await world.coach()
        await db.db.query("UPDATE providers SET venmo_handle = 'alex-rivera', safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
        _maya, maya_phone = await _booker(api, "Maya Chen", "usr_bclock4", "+14155550164")
        session_id = await _nov30_session(api, coach, maya_phone)
        upcoming = await api.get("/v1/bookings?scope=upcoming", headers=maya_phone)
        assert upcoming.status_code == 200, upcoming.text[:200]
        assert session_id in [b["sessionId"] for b in upcoming.json()["items"]]
        past = await api.get("/v1/bookings?scope=past", headers=maya_phone)
        assert past.status_code == 200, past.text[:200]
        assert session_id not in [b["sessionId"] for b in past.json()["items"]]
    finally:
        settings.override(None)


async def test_sessions_list_defaults_its_window_at_the_fixture_instant(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        coach = await world.coach()
        coach_session = await open_session(db.db, coach["userId"], "app")
        coach_headers = {"authorization": f"Bearer {coach_session['token']}"}
        lesson = await world.lesson(coach, kind="private", title="Dec 2 private", capacity=1, startTime="10:00", startDate="2026-12-02")
        [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
        await db.db.query(
            "UPDATE sessions SET starts_at = ('2026-12-02 10:00'::timestamp AT TIME ZONE 'America/Los_Angeles'),"
            " ends_at = ('2026-12-02 11:00'::timestamp AT TIME ZONE 'America/Los_Angeles') WHERE id = $1",
            [session["id"]],
        )
        listed = await api.get("/v1/coach/sessions", headers=coach_headers)
        assert listed.status_code == 200, listed.text[:200]
        assert session["id"] in [s["id"] for s in listed.json()["items"]]
    finally:
        settings.override(None)
