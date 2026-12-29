import os
import re
from urllib.parse import unquote, urlsplit

import httpx
import pytest_asyncio

from app.core import db, settings
from app.core.return_url import return_url
from app.domains.accounts.service.accounts import ensure_actor
from app.domains.accounts.service.sessions import create_session as open_session
from app.domains.settlement.service.simulator import simulate
from app.main import app
from tests import world
from tests.coverage import recorded
from tests.stories import people as story_people
from tests.stories.conftest import Client as KeyedClient


def _fixture_env() -> dict[str, str]:
    host = urlsplit(os.environ["DATABASE_URL"]).hostname or "127.0.0.1"
    port = urlsplit(os.environ["DATABASE_URL"]).port or 5432
    return {
        "VAMO_FIXTURE_OTP_CODE": "452683",
        "VAMO_FIXTURE_OPT_IN": "self-play",
        "NODE_ENV": "test",
        "VAMO_FIXTURE_EGRESS": "allowlisted-policy",
        "VAMO_FIXTURE_DISPOSABLE_DB": f"{host}:{port}",
        "PUSH_MODE": "off",
        "LOG_SINK": "off",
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


def test_return_url_carries_status_and_encoded_app_path(monkeypatch) -> None:
    monkeypatch.setenv("VAMO_APP_URL", "http://localhost:3000")
    settings.override(None)
    assert return_url("/b/bkg_1?t=abc&paid=1", "paid") == "http://localhost:3000/pay/return?status=paid&to=%2Fb%2Fbkg_1%3Ft%3Dabc%26paid%3D1"


async def test_a_paid_booking_checkout_returns_to_the_return_page(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_APP_URL", "http://localhost:3000")
    monkeypatch.setenv("LOG_SINK", "table")
    settings.override(_fixture_env())
    try:
        await story_people.card_coach(api)
        teacher = await story_people.teacher("Alex Rivera")
        evening = await world.lesson(teacher, priceCents=4000, methods=["card"])
        evening_id = {"id": await story_people.session_id(evening["offering"]["id"])}
    finally:
        settings.override(None)
    _maya, phone = await _booker(api, "Maya Return", "usr_returnmaya1", "+14155550194")
    booked_response = await api.post(
        "/v1/bookings", headers={**phone, "Idempotency-Key": "book-return-1"}, json={"sessionId": evening_id["id"], "method": "card"}
    )
    assert booked_response.status_code == 201, booked_response.text[:300]
    booked = booked_response.json()
    payment_id = urlsplit(booked["checkoutUrl"]).query.split("id=")[-1].split("&")[0]
    back = urlsplit(await simulate(db.db, "checkout", payment_id))
    assert back.path == "/pay/return"
    params = dict(part.split("=", 1) for part in back.query.split("&"))
    assert params["status"] == "paid"
    assert re.match(r"/b/" + re.escape(booked["booking"]["id"]) + r"\?t=.+&paid=1$", unquote(params["to"]))


async def test_connect_onboarding_returns_without_a_sign_in_page(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_APP_URL", "http://localhost:3000")
    settings.override(_fixture_env())
    try:
        coach_headers = await story_people.card_coach(api, "Alex Rivera")
        [row] = await db.db.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    finally:
        settings.override(None)
    assert coach_headers
    back = urlsplit(await simulate(db.db, "connect", row["id"]))
    assert back.path == "/pay/return"
    assert "to=%2Fsettings%2Fpayouts%3Freturned%3D1" in back.query


async def test_a_package_checkout_returns_to_today(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_APP_URL", "http://localhost:3000")
    settings.override(_fixture_env())
    try:
        coach_headers = await story_people.card_coach(api, "Alex Rivera")
    finally:
        settings.override(None)
    pack = await api.post(
        "/v1/coach/packages",
        headers={**coach_headers, "Idempotency-Key": "pack-return-1"},
        json={"name": "5 lessons", "credits": 5, "priceCents": 40000, "durationMinutes": 60, "kinds": ["private"]},
    )
    assert pack.status_code == 201, pack.text[:300]
    _maya, maya_phone = await _booker(api, "Maya Return", "usr_returnmaya2", "+14155550159")
    bought = await api.post(f"/v1/packages/{pack.json()['id']}/purchases", headers={**maya_phone, "Idempotency-Key": "buy-return-1"}, json={})
    assert bought.status_code in (200, 201), bought.text[:300]
    payment_id = urlsplit(bought.json()["checkoutUrl"]).query.split("id=")[-1].split("&")[0]
    back = urlsplit(await simulate(db.db, "checkout", payment_id))
    assert back.path == "/pay/return"
    assert "to=%2Ftoday%3Fpackage%3D1" in back.query
