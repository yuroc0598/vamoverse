import os
import re
from datetime import datetime
from urllib.parse import urlsplit

import httpx
import pytest
import pytest_asyncio

from app.core import db, settings
from app.domains.accounts.service.accounts import ensure_actor
from app.domains.accounts.service.fixture_otp import fixture_otp_code
from app.main import app
from tests.coverage import recorded
from tests.stories.conftest import Client as KeyedClient

CODES = "/v1/auth/codes"
VERIFY = "/v1/auth/codes/verify"


def _env(code: str | None = None, ttl: str | None = None) -> dict[str, str]:
    host = urlsplit(os.environ["DATABASE_URL"]).hostname or "127.0.0.1"
    port = urlsplit(os.environ["DATABASE_URL"]).port or 5432
    out = {
        "VAMO_FIXTURE_OPT_IN": "self-play",
        "VAMO_FIXTURE_DISPOSABLE_DB": f"{host}:{port}",
        "VAMO_FIXTURE_EGRESS": "allowlisted-policy",
        "PUSH_MODE": "off",
        "LOG_SINK": "off",
        "NODE_ENV": "test",
    }
    if code is not None:
        out["VAMO_FIXTURE_OTP_CODE"] = code
    if ttl is not None:
        out["VAMO_FIXTURE_OTP_TTL_SECONDS"] = ttl
    return out


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with KeyedClient(transport=transport, base_url="http://test") as client:
        yield client


async def _holder() -> str:

    made = await ensure_actor(db.db, {"id": "usr_otpholder1", "email": "otpholder1@example.com", "name": "Otp Holder"})
    [row] = await db.db.query("SELECT phone FROM users WHERE id = $1", [made["userId"]])
    return row["phone"] or "+14155550144"


async def test_default_off_fixture_value_is_just_a_wrong_code(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_env())
    try:
        phone = await _holder()
        assert (await api.post(CODES, json={"phone": phone, "intent": "signUp"})).status_code in (200, 201)
        wrong = await api.post(VERIFY, json={"phone": phone, "code": "111111", "intent": "signUp"})
        assert wrong.status_code == 422, wrong.text[:200]
        assert wrong.json()["error"]["details"]["reason"] == "code_wrong"
    finally:
        settings.override(None)


async def test_accepted_when_on_across_intents(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_env("000000"))
    try:
        phone = await _holder()
        signup = await api.post(VERIFY, json={"phone": "+14155550142", "code": "000000", "intent": "signUp"})
        assert signup.status_code in (200, 201), signup.text[:200]
        assert isinstance(signup.json()["completionToken"], str)
        existing = await api.post(VERIFY, json={"phone": phone, "code": "000000", "intent": "signUp"})
        assert existing.status_code in (200, 201), existing.text[:200]
        assert isinstance(existing.json()["completionToken"], str)
        reset = await api.post(VERIFY, json={"phone": phone, "code": "000000", "intent": "resetPassword"})
        assert reset.status_code in (200, 201), reset.text[:200]
        assert isinstance(reset.json()["session"]["token"], str)
        signin = await api.post(VERIFY, json={"phone": phone, "code": "000000", "intent": "signIn"})
        assert signin.status_code in (200, 201), signin.text[:200]
        assert isinstance(signin.json()["session"]["token"], str)
        assert (await api.post(CODES, json={"phone": phone, "intent": "signIn"})).status_code in (200, 201)
        wrong = await api.post(VERIFY, json={"phone": phone, "code": "111111", "intent": "signIn"})
        assert wrong.status_code == 422, wrong.text[:200]
        assert wrong.json()["error"]["details"]["reason"] == "code_wrong"
    finally:
        settings.override(None)


async def test_short_ttl_expires_the_code(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_env(None, "1"))
    try:
        phone = await _holder()
        sent = await api.post(CODES, json={"phone": phone, "intent": "signIn"})
        assert sent.status_code in (200, 201), sent.text[:200]
        expires = datetime.fromisoformat(sent.json()["expiresAt"].replace("Z", "+00:00")).timestamp()
        [present] = await db.db.query("SELECT extract(epoch from now()) AS now")
        assert expires - present["now"] < 5
        await db.db.query("UPDATE auth_codes SET expires_at = now() - interval '1 minute' WHERE phone = $1", [phone])
        gone = await api.post(VERIFY, json={"phone": phone, "code": "000000", "intent": "signIn"})
        assert gone.status_code == 400, gone.text[:200]
        assert gone.json()["error"]["details"]["reason"] == "code_expired"
    finally:
        settings.override(None)


async def test_guard_set_code_with_a_broken_fixture_env_verifies_nothing(api: httpx.AsyncClient, database: db.Db) -> None:

    settings.override({"VAMO_FIXTURE_OTP_CODE": "000000", "NODE_ENV": "test", "LOG_SINK": "off"})
    try:
        with pytest.raises(RuntimeError, match="isolated self-play"):
            fixture_otp_code()
        phone = await _holder()
        out = await api.post(VERIFY, json={"phone": phone, "code": "000000", "intent": "signIn"})
        assert out.status_code == 500, out.text[:200]
        assert re.search("internal", out.json()["error"]["code"])
    finally:
        settings.override(None)


async def test_phone_change_accepts_the_fixture_code(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_env("000000"))
    try:
        phone = "+14155550145"
        assert (await api.post("/v1/auth/start", json={"phone": phone})).status_code == 200
        await api.post(CODES, json={"phone": phone, "intent": "signUp"})
        token = (await api.post(VERIFY, json={"phone": phone, "code": "000000", "intent": "signUp"})).json()["completionToken"]
        signed = await api.post("/v1/auth/sign-up", json={"completionToken": token, "displayName": "Otp Mover", "password": "a-long-pass-phrase-9"})
        assert signed.status_code == 201, signed.text[:200]
        headers = {"authorization": f"Bearer {signed.json()['session']['token']}"}
        setup = await api.put("/v1/me/level", headers=headers, json={"playsTennis": True, "level": {"ntrp": 3.5}})
        assert setup.status_code == 200, setup.text[:200]
        await db.db.query("UPDATE users SET onboarded_at = now(), adult_confirmed_at = now() WHERE phone = $1", [phone])
        [user] = await db.db.query("SELECT id FROM users WHERE phone = $1", [phone])
        started = await api.post("/v1/me/phone-change", headers=headers, json={"phone": "(415) 555-0143", "currentPassword": "a-long-pass-phrase-9"})
        assert started.status_code == 201, started.text[:200]
        await db.db.query("UPDATE phone_change_challenges SET deliverable = false, code_hash = 'deadbeef' WHERE user_id = $1", [user["id"]])
        done = await api.post("/v1/me/phone-change/verify", headers=headers, json={"phone": "(415) 555-0143", "code": "000000"})
        assert done.status_code in (200, 201), done.text[:300]
        assert done.json()["phone"] == "+14155550143"
    finally:
        settings.override(None)
