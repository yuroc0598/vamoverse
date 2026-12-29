import os

import httpx
import pytest_asyncio

from app.core import db, settings
from app.core.fixture_caps import fixture_caps
from app.main import app
from tests import world
from tests.api.people import on_the_phone
from tests.coverage import recorded

CAPS = "/v1/app/capabilities"


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        yield client


async def _caps(api: httpx.AsyncClient, headers: dict) -> dict:
    response = await api.get(CAPS, headers=headers)
    assert response.status_code == 200, response.text[:200]
    return response.json()


async def test_capabilities_default_all_on_exact_shape(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await on_the_phone(await world.coach())
    assert await _caps(api, coach) == {"connector": True, "eventDetails": True, "privacy": True, "reportV3": True}


async def test_privacy_kill_switch(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_PRIVACY", "0")
    coach = await on_the_phone(await world.coach())
    assert await _caps(api, coach) == {"connector": True, "eventDetails": True, "privacy": False, "reportV3": True}


async def test_each_flag_dies_with_zero(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "0")
    monkeypatch.setenv("VAMO_EVENT_DETAILS", "0")
    monkeypatch.setenv("VAMO_PRIVACY", "0")
    monkeypatch.setenv("VAMO_REPORT_V3", "0")
    coach = await on_the_phone(await world.coach())
    assert await _caps(api, coach) == {"connector": False, "eventDetails": False, "privacy": False, "reportV3": False}


async def test_env_flags_on(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    monkeypatch.setenv("VAMO_EVENT_DETAILS", "1")
    monkeypatch.setenv("VAMO_PRIVACY", "1")
    coach = await on_the_phone(await world.coach())
    assert await _caps(api, coach) == {"connector": True, "eventDetails": True, "privacy": True, "reportV3": True}


async def test_every_role_is_served(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_EVENT_DETAILS", "1")
    coach = await on_the_phone(await world.coach())
    dave = await on_the_phone(await world.player("Dave Kim"))
    maya = await on_the_phone(await world.player("Maya Chen"))
    for headers in [coach, dave, maya]:
        assert await _caps(api, headers) == {"connector": True, "eventDetails": True, "privacy": True, "reportV3": True}


async def test_fixture_override_beats_env(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("PUSH_MODE", "off")
    monkeypatch.setenv("LOG_SINK", "off")
    monkeypatch.setenv("VAMO_FIXTURE_EGRESS", "allowlisted-policy")
    monkeypatch.setenv("VAMO_FIXTURE_OPT_IN", "self-play")
    monkeypatch.setenv("VAMO_FIXTURE_OTP_CODE", "452683")
    host = os.environ["DATABASE_URL"].split("@")[-1].split("/")[0]
    monkeypatch.setenv("VAMO_FIXTURE_DISPOSABLE_DB", host)
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    monkeypatch.setenv("VAMO_EVENT_DETAILS", "1")
    monkeypatch.setenv("VAMO_FIXTURE_CAPS_OVERRIDE", "connector=0")
    settings.override(None)
    assert fixture_caps() == {"connector": False}
    coach = await on_the_phone(await world.coach())
    assert await _caps(api, coach) == {"connector": False, "eventDetails": True, "privacy": True, "reportV3": True}


async def test_malformed_fixture_override_is_rejected(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("PUSH_MODE", "off")
    monkeypatch.setenv("LOG_SINK", "off")
    monkeypatch.setenv("VAMO_FIXTURE_EGRESS", "allowlisted-policy")
    monkeypatch.setenv("VAMO_FIXTURE_OPT_IN", "self-play")
    monkeypatch.setenv("VAMO_FIXTURE_OTP_CODE", "452683")
    host = os.environ["DATABASE_URL"].split("@")[-1].split("/")[0]
    monkeypatch.setenv("VAMO_FIXTURE_DISPOSABLE_DB", host)
    monkeypatch.setenv("VAMO_FIXTURE_CAPS_OVERRIDE", "connector=yes")
    settings.override(None)
    try:
        fixture_caps()
        raise AssertionError("fixture_caps did not raise")
    except RuntimeError as error:
        assert "must be" in str(error)
