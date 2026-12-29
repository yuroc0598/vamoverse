import asyncio
import datetime
import hashlib
import time

import httpx

import app.domains.accounts.service.codes as codes_svc
from app.core import db as _db
from app.core.ids import new_id
from app.domains.accounts.service.sessions import create_session, prune_sessions, rotate_session, session_for_token
from app.domains.accounts.service.sign_in import set_password
from tests import world
from tests.api.people import delete_account
from tests.stories.conftest import OTP

AUTH = "/v1/auth"


def _bearer(token: str) -> dict[str, str]:
    return {"authorization": f"Bearer {token}"}


async def _with_password(api: httpx.AsyncClient, name: str = "Maya Chen") -> tuple[dict, str]:

    person = await world.player(name)
    await set_password(_db.db, person, "longenough")
    [row] = await _db.db.query("SELECT phone FROM users WHERE id = $1", [person["userId"]])
    return person, row["phone"]


async def _alive(token: str) -> bool:
    return await session_for_token(_db.db, token) is not None


async def test_passwords_are_salted_scrypt_hashes(api: httpx.AsyncClient) -> None:
    await _with_password(api, "Maya Chen")
    await _with_password(api, "Sam Okafor")
    rows = await _db.db.query("SELECT password_hash AS hash FROM users WHERE display_name IN ('Maya Chen', 'Sam Okafor') ORDER BY id")
    assert len(rows) == 2
    for row in rows:
        assert row["hash"].startswith("scrypt$16384$8$1$")
        assert "longenough" not in row["hash"]
    assert rows[0]["hash"] != rows[1]["hash"]


async def test_wrong_password_and_unknown_number_answer_alike(api: httpx.AsyncClient) -> None:
    _, phone = await _with_password(api)

    async def timed(number: str) -> tuple[dict, float]:
        start = time.perf_counter()
        resp = await api.post(f"{AUTH}/sign-in", json={"phone": number, "password": "wrongwrong"})
        return resp.json()["error"]["details"], time.perf_counter() - start

    await timed("+14155550999")
    wrong, wrong_ms = await timed(phone)
    unknown, unknown_ms = await timed("+14155550998")
    assert unknown["reason"] == wrong["reason"] == "wrong_password"
    assert wrong["attemptsLeft"] == 9
    assert unknown_ms > wrong_ms * 0.3


async def test_session_stores_only_token_hashes(api: httpx.AsyncClient) -> None:
    _, phone = await _with_password(api)
    signed = await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "longenough"})
    assert signed.status_code == 201, signed.text[:300]
    session = signed.json()["session"]
    [row] = await _db.db.query("SELECT * FROM auth_sessions")
    assert row["access_hash"] == hashlib.sha256(session["token"].encode()).hexdigest()
    assert session["token"] not in str(row) and session["refreshToken"].split(".")[1] not in str(row)

    assert 59 * 60 < datetime.datetime.fromisoformat(session["expiresAt"]).timestamp() - time.time() <= 60 * 60


async def test_refresh_rotates_and_kills_the_old_token(api: httpx.AsyncClient) -> None:
    person, _ = await _with_password(api)
    first = await create_session(_db.db, person["userId"], "app")
    second = await rotate_session(first["refreshToken"])
    assert second is not None and second["session"]["token"] != first["token"]
    assert second["session"]["refreshToken"] != first["refreshToken"]
    assert second["session"]["refreshToken"].split(".")[0] == first["refreshToken"].split(".")[0]
    assert await _alive(first["token"]) is False
    assert await _alive(second["session"]["token"]) is True
    [row] = await _db.db.query("SELECT round(extract(epoch FROM refresh_expires_at - now()) / 86400)::int AS days FROM auth_sessions")
    assert row["days"] == 90


async def test_reused_refresh_signs_the_device_out(api: httpx.AsyncClient) -> None:
    person, _ = await _with_password(api)
    other = await create_session(_db.db, person["userId"], "app")
    first = await create_session(_db.db, person["userId"], "app")
    second = await rotate_session(first["refreshToken"])
    assert second is not None
    await _db.db.query("UPDATE auth_sessions SET rotated_at = now() - interval '11 seconds'")
    assert await rotate_session(first["refreshToken"]) is None
    assert await _alive(second["session"]["token"]) is False
    assert await _alive(other["token"]) is True
    refused = await api.post(f"{AUTH}/refresh", json={"refreshToken": second["session"]["refreshToken"]})
    assert refused.status_code == 401 and refused.json()["error"]["details"]["reason"] == "sign_in_required"


async def test_double_refresh_inside_grace_both_work(api: httpx.AsyncClient) -> None:
    person, _ = await _with_password(api)
    first = await create_session(_db.db, person["userId"], "app")
    a = await rotate_session(first["refreshToken"])
    b = await rotate_session(first["refreshToken"])
    assert a is not None and b is not None and b["session"]["token"] != a["session"]["token"]
    assert await _alive(b["session"]["token"]) is True
    assert await rotate_session(b["session"]["refreshToken"]) is not None


async def test_made_up_or_expired_refresh_touches_nothing_else(api: httpx.AsyncClient) -> None:
    person, _ = await _with_password(api)
    made = await create_session(_db.db, person["userId"], "app")
    assert await rotate_session(f"{made['refreshToken'].split('.')[0]}.made-up") is None
    assert await _alive(made["token"]) is False
    fresh = await create_session(_db.db, person["userId"], "app")
    await _db.db.query("UPDATE auth_sessions SET refresh_expires_at = now() - interval '1 second' WHERE revoked_at IS NULL")
    assert await rotate_session(fresh["refreshToken"]) is None
    assert await rotate_session("no-dot-here") is None


async def test_sign_out_leaves_other_devices(api: httpx.AsyncClient) -> None:
    person, _ = await _with_password(api)
    phone = await create_session(_db.db, person["userId"], "app")
    laptop = await create_session(_db.db, person["userId"], "web")
    tablet = await create_session(_db.db, person["userId"], "app")
    assert (await api.post(f"{AUTH}/sign-out", headers=_bearer(phone["token"]))).status_code == 204
    assert await _alive(phone["token"]) is False
    assert await rotate_session(phone["refreshToken"]) is None
    assert await _alive(laptop["token"]) is True
    assert await _alive(tablet["token"]) is True


async def test_reset_code_signs_out_every_device(api: httpx.AsyncClient) -> None:
    person, phone = await _with_password(api)
    here = await create_session(_db.db, person["userId"], "app")
    there = await create_session(_db.db, person["userId"], "web")
    await api.post(f"{AUTH}/sign-in-codes", json={"phone": phone, "purpose": "resetPassword"})
    reset = await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": OTP})
    assert reset.json()["next"] == "setPassword"
    assert await _alive(here["token"]) is False
    assert await _alive(there["token"]) is False
    assert await _alive(reset.json()["session"]["token"]) is True


async def test_password_change_keeps_this_device_only(api: httpx.AsyncClient) -> None:
    person, _ = await _with_password(api)
    here = await create_session(_db.db, person["userId"], "app")
    there = await create_session(_db.db, person["userId"], "app")

    await set_password(_db.db, person, "brandnew1", keep_token=here["token"], current_password="longenough")
    assert await _alive(here["token"]) is True
    assert await _alive(there["token"]) is False


async def test_password_change_needs_current_and_counts_wrong(api: httpx.AsyncClient) -> None:
    person, phone = await _with_password(api)
    here = await create_session(_db.db, person["userId"], "app")
    headers = _bearer(here["token"])
    refused = await api.put("/v1/me/password", headers=headers, json={"password": "brandnew1"})
    assert refused.json()["error"]["details"]["reason"] == "current_password_required"
    wrong = await api.put("/v1/me/password", headers=headers, json={"password": "brandnew1", "currentPassword": "wrongwrong"})
    assert wrong.json()["error"]["details"]["reason"] == "wrong_password"
    assert await _db.db.query("SELECT count FROM rate_limits WHERE key = $1", [f"auth-password:wrong:{phone}"]) == [{"count": 1}]
    assert (await api.put("/v1/me/password", headers=headers, json={"password": "brandnew1", "currentPassword": "longenough"})).json()["next"] == "done"
    assert (await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "brandnew1"})).status_code == 201


async def test_reset_code_allows_one_password_without_current(api: httpx.AsyncClient) -> None:
    _person, phone = await _with_password(api)
    await api.post(f"{AUTH}/sign-in-codes", json={"phone": phone, "purpose": "resetPassword"})
    reset = (await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": OTP})).json()
    headers = _bearer(reset["session"]["token"])
    assert (await api.put("/v1/me/password", headers=headers, json={"password": "brandnew1"})).json()["next"] == "done"
    again = await api.put("/v1/me/password", headers=headers, json={"password": "brandnew2"})
    assert again.json()["error"]["details"]["reason"] == "current_password_required"


async def test_reset_session_is_limited_until_password_saved(api: httpx.AsyncClient) -> None:
    person, phone = await _with_password(api)
    await _db.db.query("UPDATE users SET onboarded_at = now(), adult_confirmed_at = now() WHERE id = $1", [person["userId"]])
    await api.post(f"{AUTH}/sign-in-codes", json={"phone": phone, "purpose": "resetPassword"})
    reset = (await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": OTP})).json()
    headers = _bearer(reset["session"]["token"])
    session = await api.get("/v1/auth/session", headers=headers)
    assert (session.json()["resettingPassword"], session.json()["next"]) == (True, "setPassword")
    assert (await api.get("/v1/me/account", headers=headers)).json()["error"]["details"]["reason"] == "setup_required"
    weak = await api.put("/v1/me/password", headers=headers, json={"password": "short"})
    assert weak.json()["error"]["details"]["reason"] == "weak_password"
    assert (await api.put("/v1/me/password", headers=headers, json={"password": "brandnew1"})).json()["next"] == "done"
    assert (await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "brandnew1"})).status_code == 201


async def test_expired_reset_signs_the_device_out(api: httpx.AsyncClient) -> None:
    _person, phone = await _with_password(api)
    await api.post(f"{AUTH}/sign-in-codes", json={"phone": phone, "purpose": "resetPassword"})
    reset = (await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": OTP})).json()
    await _db.db.query("UPDATE auth_sessions SET password_reset_until = now() - interval '1 second'")
    assert await session_for_token(_db.db, reset["session"]["token"]) is None


async def test_concurrent_passwords_save_only_one(api: httpx.AsyncClient) -> None:
    _person, phone = await _with_password(api)
    await api.post(f"{AUTH}/sign-in-codes", json={"phone": phone, "purpose": "resetPassword"})
    reset = (await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": OTP})).json()
    headers = _bearer(reset["session"]["token"])
    results = await asyncio.gather(
        api.put("/v1/me/password", headers=headers, json={"password": "firstnew1"}),
        api.put("/v1/me/password", headers=headers, json={"password": "secondnew2"}),
        return_exceptions=True,
    )
    codes = sorted(r.status_code for r in results if isinstance(r, httpx.Response))
    assert codes == [200, 409] or codes == [200, 422] or codes == [200, 403]
    won = "firstnew1" if isinstance(results[0], httpx.Response) and results[0].status_code == 200 else "secondnew2"
    assert (await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": won})).status_code == 201


async def test_delete_signs_out_everywhere_and_forgets_hash(api: httpx.AsyncClient) -> None:
    person, _ = await _with_password(api)
    phone = await create_session(_db.db, person["userId"], "app")
    laptop = await create_session(_db.db, person["userId"], "web")
    [me] = await _db.db.query("SELECT phone FROM users WHERE id = $1", [person["userId"]])
    signed = await api.post(f"{AUTH}/sign-in", json={"phone": me["phone"], "password": "longenough"})
    deleted = await delete_account(api, _bearer(signed.json()["session"]["token"]))
    assert deleted.status_code == 200
    assert await _alive(phone["token"]) is False
    assert await _alive(laptop["token"]) is False
    assert await rotate_session(phone["refreshToken"]) is None
    [row] = await _db.db.query("SELECT password_hash AS hash FROM users WHERE id = $1", [person["userId"]])
    assert row["hash"] is None


async def test_hourly_job_clears_ended_sessions_and_old_codes(api: httpx.AsyncClient) -> None:
    person, _phone = await _with_password(api)
    kept = await create_session(_db.db, person["userId"], "app")
    await create_session(_db.db, person["userId"], "app")
    await create_session(_db.db, person["userId"], "web")
    await _db.db.query("UPDATE auth_sessions SET revoked_at = now() - interval '2 days' WHERE kind = 'web'")
    [kept_hash] = await _db.db.query("SELECT access_hash AS h FROM auth_sessions WHERE access_hash = $1", [hashlib.sha256(kept["token"].encode()).hexdigest()])
    await _db.db.query("UPDATE auth_sessions SET refresh_expires_at = now() - interval '1 second' WHERE kind = 'app' AND access_hash <> $1", [kept_hash["h"]])
    await api.post(f"{AUTH}/start", json={"phone": "+14155550123"})
    await _db.db.query("UPDATE auth_codes SET expires_at = now() - interval '2 days'")
    assert await prune_sessions(_db.db) == 2
    assert await _alive(kept["token"]) is True
    assert await _db.db.query("SELECT 1 FROM auth_codes") == []


async def test_five_codes_per_hour(api: httpx.AsyncClient) -> None:
    for _ in range(5):
        await api.post(f"{AUTH}/start", json={"phone": "+14155550124"})
        await _db.db.query("UPDATE auth_codes SET resend_at = now()")
    limited = await api.post(f"{AUTH}/start", json={"phone": "+14155550124"})
    assert limited.json()["error"]["details"]["reason"] == "rate_limited"


async def test_wrong_code_ladder_locks_the_day(api: httpx.AsyncClient) -> None:
    await api.post(f"{AUTH}/start", json={"phone": "+14155550131"})
    for _ in range(4):
        wrong = await api.post(f"{AUTH}/codes/verify", json={"phone": "+14155550131", "code": "111111", "intent": "signUp"})
        assert wrong.json()["error"]["details"]["reason"] == "code_wrong"
    assert (await api.post(f"{AUTH}/codes/verify", json={"phone": "+14155550131", "code": "111111", "intent": "signUp"})).json()["error"]["details"][
        "reason"
    ] == "too_many_attempts"
    await _db.db.query("UPDATE auth_codes SET resend_at = now()")
    await api.post(f"{AUTH}/start", json={"phone": "+14155550131"})
    for _ in range(4):
        await api.post(f"{AUTH}/codes/verify", json={"phone": "+14155550131", "code": "111111", "intent": "signUp"})
    locked = await api.post(f"{AUTH}/codes/verify", json={"phone": "+14155550131", "code": "111111", "intent": "signUp"})
    assert locked.status_code == 429 and locked.json()["error"]["details"]["reason"] == "code_locked"
    await _db.db.query("UPDATE auth_codes SET resend_at = now()")
    assert (await api.post(f"{AUTH}/start", json={"phone": "+14155550131"})).json()["error"]["details"]["reason"] == "code_locked"
    resp = await api.post(f"{AUTH}/codes/verify", json={"phone": "+14155550131", "code": OTP, "intent": "signUp"})
    assert resp.json()["error"]["details"]["reason"] == "code_locked"
    await _db.db.query("UPDATE rate_limits SET window_start = now() - interval '25 hours' WHERE key = 'auth-code:wrong:+14155550131'")
    await api.post(f"{AUTH}/start", json={"phone": "+14155550131"})
    final = await api.post(f"{AUTH}/codes/verify", json={"phone": "+14155550131", "code": OTP, "intent": "signUp"})
    assert final.status_code == 201 and final.json()["completionToken"] != ""


async def test_right_code_clears_wrong_count(api: httpx.AsyncClient) -> None:
    await api.post(f"{AUTH}/start", json={"phone": "+14155550132"})
    for _ in range(3):
        await api.post(f"{AUTH}/codes/verify", json={"phone": "+14155550132", "code": "111111", "intent": "signUp"})
    await api.post(f"{AUTH}/codes/verify", json={"phone": "+14155550132", "code": OTP, "intent": "signUp"})
    assert await _db.db.query("SELECT 1 FROM rate_limits WHERE key = 'auth-code:wrong:+14155550132'") == []


async def test_ten_codes_per_day(api: httpx.AsyncClient) -> None:
    await _db.db.query("INSERT INTO rate_limits (key, window_start, count) VALUES ('phone-code:day:+14155550133', now(), 10)")
    limited = await api.post(f"{AUTH}/start", json={"phone": "+14155550133"})
    assert limited.json()["error"]["details"]["reason"] == "rate_limited"


async def test_common_and_weak_passwords_refused(api: httpx.AsyncClient) -> None:
    person, _phone = await _with_password(api)
    here = await create_session(_db.db, person["userId"], "app")
    headers = _bearer(here["token"])
    for password in ("password123", "Password1", "12345678", "qwertyuiop", "aaaaaaaaaa", "tennis123"):
        refused = await api.put("/v1/me/password", headers=headers, json={"password": password, "currentPassword": "longenough"})
        assert refused.json()["error"]["details"]["reason"] == "common_password", password
    weak = await api.put("/v1/me/password", headers=headers, json={"password": "short", "currentPassword": "longenough"})
    assert weak.json()["error"]["details"]["reason"] == "weak_password"


async def test_ninety_day_absolute_cap(api: httpx.AsyncClient) -> None:
    person, _ = await _with_password(api)
    web = await create_session(_db.db, person["userId"], "web")
    app = await create_session(_db.db, person["userId"], "app")
    await _db.db.query("UPDATE auth_sessions SET created_at = now() - interval '89 days 23 hours', last_used_at = now() - interval '2 hours'")
    assert await _alive(web["token"]) is True
    rotated = await rotate_session(app["refreshToken"])
    assert rotated is not None
    [row] = await _db.db.query("SELECT bool_and(access_expires_at <= created_at + interval '90 days') AS ok FROM auth_sessions")
    assert row["ok"] is True
    [row] = await _db.db.query("SELECT bool_and(COALESCE(refresh_expires_at, access_expires_at) <= created_at + interval '90 days') AS ok FROM auth_sessions")
    assert row["ok"] is True


async def test_reset_sign_out_stops_push(api: httpx.AsyncClient) -> None:
    person, phone = await _with_password(api)
    here = await create_session(_db.db, person["userId"], "app")

    await _db.db.query("INSERT INTO devices (id, user_id, token, environment) VALUES ($1, $2, $3, 'sandbox')", [new_id("dev"), person["userId"], "cd" * 32])
    assert await _db.db.query("SELECT 1 FROM devices WHERE user_id = $1", [person["userId"]]) != []
    await api.post(f"{AUTH}/sign-in-codes", json={"phone": phone, "purpose": "resetPassword"})
    await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": OTP})
    assert await _db.db.query("SELECT 1 FROM devices WHERE user_id = $1", [person["userId"]]) == []
    assert here["token"]


async def test_password_change_needs_current_before_setup(api: httpx.AsyncClient) -> None:

    person = await world.player("Maya Chen")
    await set_password(_db.db, person, "longenough")
    await _db.db.query("UPDATE users SET onboarded_at = NULL WHERE id = $1", [person["userId"]])
    here = await create_session(_db.db, person["userId"], "app")
    refused = await api.put("/v1/me/password", headers=_bearer(here["token"]), json={"password": "brandnew1"})
    assert refused.json()["error"]["details"]["reason"] == "current_password_required"


async def test_ten_wrong_passwords_then_limited(api: httpx.AsyncClient) -> None:
    _, phone = await _with_password(api)
    reasons = []
    for _ in range(25):
        resp = await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "wrongwrong"})
        reasons.append(resp.json()["error"]["details"]["reason"])
    assert reasons.count("wrong_password") == 10
    assert reasons.count("rate_limited") == 15
    assert (await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "longenough"})).json()["error"]["details"]["reason"] == "rate_limited"


async def test_thirty_wrong_passwords_per_day(api: httpx.AsyncClient) -> None:
    _, phone = await _with_password(api)
    for _ in range(3):
        for _ in range(10):
            resp = await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "wrongwrong"})
            assert resp.json()["error"]["details"]["reason"] == "wrong_password"
        await _db.db.query("UPDATE rate_limits SET window_start = now() - interval '2 hours' WHERE key = $1", [f"auth-password:wrong:{phone}"])
    assert (await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "longenough"})).json()["error"]["details"]["reason"] == "rate_limited"


async def test_code_texts_stop_at_budget_with_alert(api: httpx.AsyncClient, monkeypatch) -> None:

    monkeypatch.setenv("TWILIO_ACCOUNT_SID", "AC123")
    monkeypatch.setenv("TWILIO_AUTH_TOKEN", "token")
    monkeypatch.setenv("TWILIO_FROM", "+14155550000")
    monkeypatch.setenv("SMS_DAILY_BUDGET", "5")
    calls: list = []

    async def fake_send(to: str, body: str) -> bool:
        calls.append((to, body))
        return True

    monkeypatch.setattr(codes_svc, "send_sms", fake_send)
    for i in range(5):
        started = await api.post(f"{AUTH}/start", json={"phone": f"+1415555014{i}"})
        assert started.status_code == 200, started.text[:200]
    assert len(calls) == 5
    stopped = await api.post(f"{AUTH}/start", json={"phone": "+14155550149"})
    assert stopped.status_code == 503 and stopped.json()["error"]["details"]["reason"] == "auth_unavailable"
    assert len(calls) == 5
    assert await _db.db.query("SELECT count FROM rate_limits WHERE key = 'sms-budget:day'") == [{"count": 6}]


async def test_dev_codes_skip_the_text_budget(api: httpx.AsyncClient, monkeypatch) -> None:
    monkeypatch.setenv("SMS_DAILY_BUDGET", "1")
    for i in range(3):
        started = await api.post(f"{AUTH}/start", json={"phone": f"+1415555015{i}"})
        assert started.status_code == 200, started.text[:200]
    assert await _db.db.query("SELECT 1 FROM rate_limits WHERE key = 'sms-budget:day'") == []
