import os
from urllib.parse import urlsplit

import httpx
import pytest_asyncio

from app.core import db, settings
from app.domains.connector.mcp.oauth import users as oauth_users
from app.main import app
from tests.api.people import HERE
from tests.coverage import recorded

AUTH = "/v1/auth"
CODE = "123456"


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with httpx.AsyncClient(transport=transport, base_url=HERE) as client:
        yield client


def _fixture_env() -> dict[str, str]:
    host = urlsplit(os.environ["DATABASE_URL"]).hostname or "127.0.0.1"
    port = urlsplit(os.environ["DATABASE_URL"]).port or 5432
    return {
        "VAMO_FIXTURE_OTP_CODE": CODE,
        "VAMO_FIXTURE_OPT_IN": "self-play",
        "NODE_ENV": "test",
        "VAMO_FIXTURE_EGRESS": "allowlisted-policy",
        "VAMO_FIXTURE_DISPOSABLE_DB": f"{host}:{port}",
        "PUSH_MODE": "off",
        "LOG_SINK": "off",
    }


async def _sign_up(api: httpx.AsyncClient, phone: str) -> dict:
    started = (await api.post(f"{AUTH}/start", json={"phone": phone})).json()
    assert started["step"] == "code"
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signUp"})
    token = (await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": CODE, "intent": "signUp"})).json()["completionToken"]
    done = await api.post(
        f"{AUTH}/sign-up",
        json={"completionToken": token, "displayName": "Pat Person", "password": "a-long-pass-phrase-9"},
    )
    assert done.status_code == 201, done.text
    return done.json()


async def _seed_assistant_access(user_id: str) -> None:

    await oauth_users.ensure_oauth_user(db.db, {"id": user_id, "email": f"{user_id}@example.com", "name": "Test User"})
    await db.db.query(
        'INSERT INTO "oauthClient" ("id", "clientId", "redirectUris", "name", "scopes")'
        " VALUES ('oc_disc', 'claude', '[]', 'Claude', '[\"read\",\"write\"]')"
        " ON CONFLICT DO NOTHING"
    )
    await db.db.query(
        "INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles) VALUES ($1, 'claude', 'Claude', '{read,write}', '{}')",
        [user_id],
    )
    await db.db.query(
        'INSERT INTO "oauthAccessToken" ("id", "token", "clientId", "userId", "expiresAt", "createdAt", "scopes")'
        " VALUES ('oat_disc', 'tok', 'claude', $1, now() + interval '1 hour', now(), '[\"read\"]')",
        [user_id],
    )
    await db.db.query(
        'INSERT INTO "oauthRefreshToken" ("id", "token", "clientId", "userId", "expiresAt", "createdAt", "scopes")'
        " VALUES ('ort_disc', 'rtok', 'claude', $1, now() + interval '1 day', now(), '[\"read\"]')",
        [user_id],
    )
    await db.db.query(
        'INSERT INTO "oauthConsent" ("id", "clientId", "userId", "scopes", "createdAt", "updatedAt")'
        " VALUES ('ocn_disc', 'claude', $1, '[\"read\"]', now(), now())",
        [user_id],
    )
    await db.db.query(
        "INSERT INTO assistant_preapprovals (user_id, family, scope, expires_at, used_at) VALUES ($1, 'chatgpt', 'read', now() + interval '1 hour', NULL)",
        [user_id],
    )


async def _access(user_id: str) -> dict[str, int]:
    async def count(sql: str) -> int:
        return (await db.db.query(sql, [user_id]))[0]["n"]

    return {
        "grants": await count("SELECT count(*)::int AS n FROM assistant_grants WHERE user_id = $1 AND revoked_at IS NULL"),
        "accessTokens": await count('SELECT count(*)::int AS n FROM "oauthAccessToken" WHERE "userId" = $1'),
        "refreshTokens": await count('SELECT count(*)::int AS n FROM "oauthRefreshToken" WHERE "userId" = $1'),
        "preapprovals": await count("SELECT count(*)::int AS n FROM assistant_preapprovals WHERE user_id = $1 AND used_at IS NULL"),
    }


async def test_password_reset_revokes_grants_and_drops_tokens(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        phone = "+14155550111"
        await _sign_up(api, phone)
        [user] = await db.db.query("SELECT id FROM users WHERE phone = $1", [phone])
        await _seed_assistant_access(user["id"])
        assert await _access(user["id"]) == {"grants": 1, "accessTokens": 1, "refreshTokens": 1, "preapprovals": 1}
        await api.post(f"{AUTH}/sign-in-codes", json={"phone": phone, "purpose": "resetPassword"})
        reset = (await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": CODE})).json()
        finished = await api.post(
            f"{AUTH}/password-reset",
            headers={"authorization": f"Bearer {reset['session']['token']}"},
            json={"password": "brand-new-password-1"},
        )
        assert finished.status_code == 201, finished.text
        assert await _access(user["id"]) == {"grants": 0, "accessTokens": 0, "refreshTokens": 0, "preapprovals": 0}
    finally:
        settings.override(None)


async def test_phone_change_revokes_assistants_but_keeps_the_session(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        phone = "+14155550112"
        signed = await _sign_up(api, phone)
        token = signed["session"]["token"]
        bearer = {"authorization": f"Bearer {token}"}
        setup = await api.put("/v1/me/level", headers=bearer, json={"playsTennis": True, "level": {"ntrp": 3.5}})
        assert setup.status_code == 200, setup.text
        await db.db.query("UPDATE users SET onboarded_at = now() WHERE phone = $1", [phone])
        [user] = await db.db.query("SELECT id FROM users WHERE phone = $1", [phone])
        await _seed_assistant_access(user["id"])
        assert await _access(user["id"]) == {"grants": 1, "accessTokens": 1, "refreshTokens": 1, "preapprovals": 1}
        started = await api.post("/v1/me/phone-change", headers=bearer, json={"phone": "+14155550142", "currentPassword": "a-long-pass-phrase-9"})
        assert started.status_code == 201, started.text
        verified = await api.post("/v1/me/phone-change/verify", headers=bearer, json={"phone": "+14155550142", "code": CODE})
        assert verified.status_code == 200, verified.text
        assert await _access(user["id"]) == {"grants": 0, "accessTokens": 0, "refreshTokens": 0, "preapprovals": 0}
        [kept] = await db.db.query("SELECT count(*)::int AS n FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL", [user["id"]])
        assert kept["n"] >= 1
    finally:
        settings.override(None)


async def test_plain_sign_out_leaves_grants_and_tokens_alone(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        phone = "+14155550113"
        signed = await _sign_up(api, phone)
        [user] = await db.db.query("SELECT id FROM users WHERE phone = $1", [phone])
        await _seed_assistant_access(user["id"])
        assert await _access(user["id"]) == {"grants": 1, "accessTokens": 1, "refreshTokens": 1, "preapprovals": 1}
        left = await api.post(f"{AUTH}/sign-out", headers={"authorization": f"Bearer {signed['session']['token']}"})
        assert left.status_code == 204, left.text
        assert await _access(user["id"]) == {"grants": 1, "accessTokens": 1, "refreshTokens": 1, "preapprovals": 1}
    finally:
        settings.override(None)
