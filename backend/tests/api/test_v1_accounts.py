import os
from urllib.parse import urlsplit

import httpx

from app.core import db, settings
from tests.api.people import HERE

AUTH = "/v1/auth"
WEB = {"origin": HERE}
CODE = "123456"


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


async def _sign_up(api: httpx.AsyncClient, phone: str, headers: dict[str, str] | None = None) -> httpx.Response:
    started = (await api.post(f"{AUTH}/start", json={"phone": phone})).json()
    assert started["step"] == "code"
    sent = (await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signUp"})).json()
    assert sent["attemptsLeft"] == 5
    token = (await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": CODE, "intent": "signUp"})).json()["completionToken"]
    done = await api.post(f"{AUTH}/sign-up", json={"completionToken": token, "displayName": "Maya Chen", "password": "a-long-pass-phrase-9"}, headers=headers)
    assert done.status_code == 201
    return done


async def test_sign_up_sign_in_and_out_on_the_phone(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        done = (await _sign_up(api, "+14155550101")).json()
        assert (done["next"], done["session"]["refreshToken"] != "") == ("setup", True)
        signed_in = (await api.post(f"{AUTH}/sign-in", json={"phone": "+14155550101", "password": "a-long-pass-phrase-9"})).json()
        assert signed_in["next"] == "setup"
        fresh = await api.post(f"{AUTH}/refresh", json={"refreshToken": signed_in["session"]["refreshToken"]})
        assert (fresh.status_code, fresh.json()["session"]["token"] != signed_in["session"]["token"]) == (200, True)
        assert (await api.post(f"{AUTH}/sign-out", headers={"authorization": f"Bearer {fresh.json()['session']['token']}"})).status_code == 204
        assert (await api.post(f"{AUTH}/refresh", json={"refreshToken": signed_in["session"]["refreshToken"]})).status_code == 401
    finally:
        settings.override(None)


async def test_browser_gets_a_cookie_and_null(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        done = await _sign_up(api, "+14155550102", WEB)
        answered = done.json()["session"]
        assert (answered, "vamo_session" in done.headers.get("set-cookie", "")) == (None, True)
        cookie = {"cookie": done.headers["set-cookie"].split(";")[0], "origin": HERE}
        left = await api.post(f"{AUTH}/sign-out", headers=cookie)
        assert (left.status_code, "Max-Age=0" in left.headers.get("set-cookie", "")) == (204, True)
    finally:
        settings.override(None)


async def test_password_reset_and_expired_refresh(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        await _sign_up(api, "+14155550103")
        phone = "+14155550103"
        await api.post(f"{AUTH}/sign-in-codes", json={"phone": phone, "purpose": "resetPassword"})
        reset = (await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": CODE})).json()
        assert reset["next"] == "setPassword"
        finished = await api.post(
            f"{AUTH}/password-reset", headers={"authorization": f"Bearer {reset['session']['token']}"}, json={"password": "a-new-pass-phrase-9"}
        )
        assert (finished.status_code, finished.json()["next"]) == (201, "setup")
        signed_in = (await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "a-new-pass-phrase-9"})).json()
        user_id = (await database.query("SELECT id FROM users WHERE phone = $1", [phone]))[0]["id"]
        await database.query("UPDATE auth_sessions SET access_expires_at = now() - interval '1 hour' WHERE user_id = $1 AND kind = 'app'", [user_id])
        expired = await api.post(
            f"{AUTH}/refresh",
            headers={"authorization": f"Bearer {signed_in['session']['token']}"},
            json={"refreshToken": signed_in["session"]["refreshToken"]},
        )
        assert (expired.status_code, expired.json()["session"]["token"] != signed_in["session"]["token"]) == (200, True)
    finally:
        settings.override(None)


ME = "/v1/me"


def _bearer(token: str) -> dict[str, str]:
    return {"authorization": f"Bearer {token}"}


async def _finish_setup(api: httpx.AsyncClient, database: db.Db, phone: str, token: str) -> None:
    setup = await api.put(f"{ME}/level", headers=_bearer(token), json={"playsTennis": True, "level": {"ntrp": 3.5}})
    assert setup.status_code == 200
    await database.query("UPDATE users SET onboarded_at = now() WHERE phone = $1", [phone])


async def test_me_session_account_level_and_suggestions(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        done = (await _sign_up(api, "+14155550104")).json()
        token = done["session"]["token"]
        session = (await api.get(f"{AUTH}/session", headers=_bearer(token))).json()
        assert (session["phone"], session["phoneText"], "tabs" in session) == ("+14155550104", "(415) 555-0104", True)
        account = (await api.get(f"{ME}/account", headers=_bearer(token))).json()
        assert (account["email"], account["emailNotifications"]["on"], account["aboutMe"]) == (None, False, None)
        leveled = (await api.put(f"{ME}/level", headers=_bearer(token), json={"playsTennis": True, "level": {"ntrp": 3.5}})).json()
        assert leveled["displayName"] == "Maya Chen"
        await database.query("UPDATE users SET onboarded_at = now() WHERE phone = $1", ["+14155550104"])
        updated = await api.patch(
            f"{ME}/account",
            headers=_bearer(token),
            json={"displayName": "Maya C", "city": "Reno", "aboutMe": "Tennis mom.", "email": "maya@example.com", "notifyEmail": True},
        )
        assert updated.status_code == 200
        again = (await api.get(f"{ME}/account", headers=_bearer(token))).json()
        assert (again["displayName"], again["city"], again["aboutMe"], again["email"], again["emailNotifications"]["on"]) == (
            "Maya C",
            "Reno",
            "Tennis mom.",
            "maya@example.com",
            True,
        )
        suggested = (await api.post(f"{ME}/username-suggestions", headers=_bearer(token), json={"name": "Maya Chen"})).json()
        assert suggested["username"] != ""
    finally:
        settings.override(None)


async def test_me_password_change_way(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        phone = "+14155550105"
        done = (await _sign_up(api, phone)).json()
        token = done["session"]["token"]
        await _finish_setup(api, database, phone, token)
        refused = await api.put(f"{ME}/password", headers=_bearer(token), json={"password": "a-new-pass-phrase-9"})
        assert (refused.status_code, refused.json()["error"]["code"]) == (422, "invalid_input")
        changed = (
            await api.put(f"{ME}/password", headers=_bearer(token), json={"password": "a-new-pass-phrase-9", "currentPassword": "a-long-pass-phrase-9"})
        ).json()
        assert changed["next"] == "done"
        proof = (await api.post(f"{ME}/password/proof", headers=_bearer(token), json={"currentPassword": "a-new-pass-phrase-9"})).json()
        assert proof["proof"] != ""
        finished = (await api.post(f"{ME}/password/change", headers=_bearer(token), json={"proof": proof["proof"], "password": "a-third-pass-phrase-9"})).json()
        assert (finished["changed"], finished["signedOutOtherDevices"]) == (True, 0)
        signed_in = await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "a-third-pass-phrase-9"})
        assert signed_in.status_code == 201
    finally:
        settings.override(None)


async def test_me_password_code_way(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        phone = "+14155550106"
        done = (await _sign_up(api, phone)).json()
        token = done["session"]["token"]
        await _finish_setup(api, database, phone, token)
        sent = (await api.post(f"{ME}/password/codes", headers=_bearer(token))).json()
        assert sent["attemptsLeft"] == 5
        proof = (await api.post(f"{ME}/password/codes/verify", headers=_bearer(token), json={"code": "000000"})).json()
        finished = (
            await api.post(f"{ME}/password/change", headers=_bearer(token), json={"proof": proof["proof"], "password": "code-set-pass-phrase-9"})
        ).json()
        assert finished["changed"] is True
    finally:
        settings.override(None)


async def test_me_phone_change_way(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        done = (await _sign_up(api, "+14155550107")).json()
        token = done["session"]["token"]
        await _finish_setup(api, database, "+14155550107", token)
        started = (
            await api.post(f"{ME}/phone-change", headers=_bearer(token), json={"phone": "+14155550108", "currentPassword": "a-long-pass-phrase-9"})
        ).json()
        assert (started["phone"], started["attemptsLeft"]) == ("+14155550108", 5)
        await database.query("UPDATE phone_change_challenges SET resend_at = now() - interval '1 minute' WHERE new_phone = $1", ["+14155550108"])
        await database.query("DELETE FROM rate_limits WHERE key = $1", ["phone-change:resend:+14155550108"])
        resent = (await api.post(f"{ME}/phone-change/resend", headers=_bearer(token), json={"phone": "+14155550108"})).json()
        assert resent["phone"] == "+14155550108"
        swapped = (await api.post(f"{ME}/phone-change/verify", headers=_bearer(token), json={"phone": "+14155550108", "code": CODE})).json()
        assert swapped["phone"] == "+14155550108"
        signed_in = await api.post(f"{AUTH}/sign-in", json={"phone": "+14155550108", "password": "a-long-pass-phrase-9"})
        assert signed_in.status_code == 201
    finally:
        settings.override(None)


async def test_me_set_password_during_reset_and_delete(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        phone = "+14155550109"
        await _sign_up(api, phone)
        await api.post(f"{AUTH}/sign-in-codes", json={"phone": phone, "purpose": "resetPassword"})
        reset = (await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": CODE})).json()
        assert reset["next"] == "setPassword"
        set_from_reset = await api.put(f"{ME}/password", headers=_bearer(reset["session"]["token"]), json={"password": "reset-set-pass-phrase-9"})
        assert (set_from_reset.status_code, set_from_reset.json()["next"]) == (200, "setup")
        token = (await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "reset-set-pass-phrase-9"})).json()["session"]["token"]
        bad_delete = await api.post(f"{ME}/account/delete", headers=_bearer(token), json={"confirm": "no"})
        assert bad_delete.status_code == 422
        deleted = await api.post(f"{ME}/account/delete", headers=_bearer(token), json={"confirm": "DELETE"})
        assert (deleted.status_code, deleted.json()) == (200, {"deleted": True})
        assert (await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "reset-set-pass-phrase-9"})).status_code == 400
    finally:
        settings.override(None)


async def test_me_over_browser_cookie(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        done = await _sign_up(api, "+14155550110", WEB)
        cookie = {"cookie": done.headers["set-cookie"].split(";")[0], "origin": HERE}
        account = await api.get(f"{ME}/account", headers=cookie)
        assert (account.status_code, account.json()["phone"]) == (200, "+14155550110")
    finally:
        settings.override(None)


async def test_delete_forgets_idempotency_answers(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        phone = "+14155550111"
        done = (await _sign_up(api, phone)).json()
        token = done["session"]["token"]
        user_id = (await database.query("SELECT id FROM users WHERE phone = $1", [phone]))[0]["id"]
        await database.query(
            "INSERT INTO api_requests (user_id, key, fingerprint, status, answer) VALUES ($1, 'key-settled', 'fp', 200, '{\"personal\": \"data\"}')",
            [user_id],
        )
        await database.query("INSERT INTO api_requests (user_id, key, fingerprint) VALUES ($1, 'key-in-flight', 'fp')", [user_id])
        deleted = await api.post(f"{ME}/account/delete", headers={**_bearer(token), "Idempotency-Key": "delete-once"}, json={"confirm": "DELETE"})
        assert (deleted.status_code, deleted.json()) == (200, {"deleted": True})
        assert await database.query("SELECT key FROM api_requests WHERE user_id = $1", [user_id]) == []
        await database.query("UPDATE api_requests SET status = 200, answer = '{}' WHERE user_id = $1 AND key = 'key-in-flight'", [user_id])
        assert await database.query("SELECT key FROM api_requests WHERE user_id = $1", [user_id]) == []
    finally:
        settings.override(None)


async def test_sign_in_theft_and_reuse(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        phone = "+14155550309"
        first = (await _sign_up(api, phone)).json()["session"]
        second = (await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "a-long-pass-phrase-9"})).json()["session"]
        await _finish_setup(api, database, phone, first["token"])
        rotated = (await api.post(f"{AUTH}/refresh", json={"refreshToken": first["refreshToken"]})).json()["session"]
        assert (await api.post(f"{AUTH}/refresh", json={"refreshToken": first["refreshToken"]})).status_code == 200
        await database.query("UPDATE auth_sessions SET rotated_at = now() - interval '60 seconds'")
        assert (await api.post(f"{AUTH}/refresh", json={"refreshToken": first["refreshToken"]})).status_code == 401
        assert (await api.post(f"{AUTH}/refresh", json={"refreshToken": rotated["refreshToken"]})).status_code == 401
        await api.put(f"{ME}/password", headers=_bearer(second["token"]), json={"password": "changed-pass-phrase-9"})
        live = (await api.post(f"{AUTH}/refresh", json={"refreshToken": second["refreshToken"]})).json()["session"]
        proof = (await api.post(f"{AUTH}/sign-out/proof", headers=_bearer(live["token"]), json={"deviceToken": None})).json()["signOutProof"]["proof"]
        assert (await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": proof})).status_code == 204
        assert (await api.get(f"{ME}/account", headers=_bearer(live["token"]))).status_code == 401
        assert (await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": proof})).status_code == 204
        bad = await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": "sop_" + "0" * 32 + "-" + "0" * 64})
        assert bad.status_code == 400
        await api.post(f"{AUTH}/sign-in-codes", json={"phone": phone, "purpose": "resetPassword"})
        reset = (await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": CODE})).json()
        assert (await api.get(f"{ME}/account", headers=_bearer(reset["session"]["token"]))).status_code == 403
        unknown = await api.post(f"{AUTH}/sign-in-codes", json={"phone": "+14155559999", "purpose": "signIn"})
        assert unknown.status_code == 422
    finally:
        settings.override(None)
