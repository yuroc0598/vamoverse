import os
import uuid
from urllib.parse import urlsplit

import httpx
import pytest_asyncio

from app.core import db, settings
from app.core.activity import sink as activity_sink
from app.domains.accounts.service.accounts import load_actor
from app.domains.accounts.service.sessions import create_session as _create_session
from app.main import app
from tests import world
from tests.coverage import recorded

AUTH = "/v1/auth"
CODE = "123456"
SITE = {"Sec-Fetch-Site": "same-origin"}
SECRETS = ["sentinel", "zebulon", "2015-07-19", "5550199", "qx-kid", "424242"]


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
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


def _table_env() -> dict[str, str]:
    return {**_fixture_env(), "LOG_SINK": "table"}


_keys = iter(range(10**6))


def _key() -> dict[str, str]:
    return {"Idempotency-Key": f"privacy-{next(_keys):06d}"}


async def test_no_secret_name_or_number_ever_reaches_the_log(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        activity_sink._rows.clear()
        phone = "+14155550199"
        assert (await api.post(f"{AUTH}/start", json={"phone": "(415) 555-0199"})).status_code == 200
        await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signUp"})
        token = (await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": CODE, "intent": "signUp"})).json()["completionToken"]
        signed = await api.post(
            f"{AUTH}/sign-up",
            json={"completionToken": token, "displayName": "Zebulon Sentinel", "password": "sentinel-secret-phrase-9"},
        )
        assert signed.status_code == 201, signed.text
        settings.override(_table_env())
        me = {"authorization": f"Bearer {signed.json()['session']['token']}"}
        setup = await api.put("/v1/me/level", headers=me, json={"playsTennis": True, "level": {"ntrp": 3.5}})
        assert setup.status_code == 200, setup.text
        await db.db.query("UPDATE users SET onboarded_at = now(), adult_confirmed_at = now() WHERE phone = $1", [phone])
        [user] = await db.db.query("SELECT id FROM users WHERE phone = $1", [phone])

        kid = await api.post(
            "/v1/players",
            headers={**me, **_key()},
            json={"displayName": "Qx-kid Sentinel", "birthDate": "2015-07-19", "guardianConsent": True},
        )
        assert kid.status_code == 201, kid.text

        coach = await world.coach()
        made = await world.lesson(coach, capacity=4)
        [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])

        me_actor = await load_actor(db.db, user["id"])
        assert me_actor is not None
        await world.booked(me_actor, session["id"])
        opened = await api.post("/v1/threads", headers={**me, **_key()}, json={"providerId": coach["providerId"]})
        assert opened.status_code == 201, opened.text
        thread_id = opened.json()["threadId"]
        sent = await api.post(f"/v1/threads/{thread_id}/messages", headers={**me, **_key()}, json={"body": "SENTINEL-MSG-7 my kid is sick"})
        assert sent.status_code == 201, sent.text
        reported = await api.post(f"/v1/threads/{thread_id}/report", headers={**me, **_key()}, json={"reason": "SENTINEL-REASON-5"})
        assert reported.status_code in (200, 204), reported.text

        _dana = await world.player("Dana Cruz")
        [dana_user] = await db.db.query("SELECT id FROM users WHERE display_name = 'Dana Cruz'")
        asked = await api.post("/v1/connection-requests", headers={**me, **_key()}, json={"userId": dana_user["id"], "note": "SENTINEL-NOTE-3 hit Saturday?"})
        assert asked.status_code == 201, asked.text

        dana_session = await _create_session(db.db, dana_user["id"], "app")
        flagged = await api.post(
            f"/v1/connection-requests/{asked.json()['requestId']}/report",
            headers={"authorization": f"Bearer {dana_session['token']}", "Idempotency-Key": _key()["Idempotency-Key"]},
            json={"reason": "SENTINEL-REASON-6"},
        )
        assert flagged.status_code in (200, 204), flagged.text

        found = await api.post("/v1/people/search", headers=me, json={"query": "Sentinelsearch"})
        assert found.status_code == 200, found.text
        assert (await api.post("/v1/threads/search", headers=me, json={"q": "SentinelChat"})).status_code == 200
        assert (await api.get("/v1/search", headers=me, params={"q": "Sentinel coach"})).status_code == 200

        batch = await api.post(
            "/api/log",
            headers=SITE,
            json={
                "source": "web",
                "sessionId": str(uuid.uuid4()),
                "events": [
                    {"kind": "tap", "name": "chat.send", "props": {"text": "SENTINEL-CLIENT typed", "words": "Sentinel words here"}},
                    {"kind": "search", "name": "find.search", "props": {"query": "sentinel", "code": 424242, "digits": "4155550199"}},
                    {"kind": "search", "name": "find.search", "props": {"query": "sentinel"}},
                    {"kind": "error", "name": "Sentinel Zebulon broke", "props": {}},
                ],
            },
        )
        assert batch.status_code == 200, batch.text

        await activity_sink.flush_activity()
        dump = await db.db.query(
            "SELECT concat_ws(' | ', source, kind, name, user_id, session_id, request_id, screen, code, app_version, props::text) AS line"
            " FROM activity_log ORDER BY id"
        )
        assert len(dump) > 10
        lines = [d["line"] for d in dump]
        assert [line for line in lines if any(secret.lower() in line.lower() for secret in SECRETS)] == []
        assert "Zebulon Sentinel" not in " ".join(lines)
    finally:
        settings.override(None)
