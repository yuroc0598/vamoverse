import asyncio
from datetime import timedelta
from typing import Any
from unittest.mock import patch

import httpx

from app.core import clock, db, settings
from app.domains.accounts.service.sessions import create_session
from tests.stories.conftest import base_env, fresh_phone, onboard_player, signup

AUTH = "/v1/auth"
ME = "/v1/me"
PASS = "a-long-pass-phrase-9"
REAL = "000000"
WRONG = "111111"
NEW = "a-brand-new-pass-1"


def reason_of(response: httpx.Response) -> str:
    body = response.json()
    error = body.get("error", {})
    details = error.get("details") or {}
    return f"{response.status_code}:{details.get('reason', error.get('code'))}"


async def holder(api: httpx.AsyncClient, database: db.Db, name: str = "Pat") -> tuple[str, str]:
    phone = fresh_phone()
    token = await signup(api, phone, f"{name} Holder")
    headers = {"authorization": f"Bearer {token}"}
    changed = await api.put(f"{ME}/password", headers=headers, json={"password": PASS, "currentPassword": "secret-pw-1"})
    assert changed.status_code == 200, changed.text[:200]
    await onboard_player(api, token, f"{name} Holder")
    return phone, token


async def live_sessions(database: db.Db, user_id: str) -> list:
    return await database.query("SELECT id FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL", [user_id])


async def resetting_sessions(database: db.Db, user_id: str) -> list:
    return await database.query(
        "SELECT id FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL AND password_reset_until IS NOT NULL AND password_reset_until > now()",
        [user_id],
    )


async def test_optional_code_sign_in_is_ordinary_and_leaves_everything(api: httpx.AsyncClient, database: db.Db) -> None:
    phone, _ = await holder(api, database)
    [user] = await database.query("SELECT id, password_hash FROM users WHERE phone = $1", [phone])
    other = await create_session(database, user["id"], "app")
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signIn"})
    done = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "signIn"})
    assert done.status_code == 201
    assert done.json()["next"] == "done"
    assert await resetting_sessions(database, user["id"]) == []
    [other_row] = await database.query(
        "SELECT revoked_at FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')", [other["token"]]
    )
    assert other_row["revoked_at"] is None
    [same] = await database.query("SELECT password_hash FROM users WHERE id = $1", [user["id"]])
    assert same["password_hash"] == user["password_hash"]
    assert reason_of(await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "signIn"})) == "400:no_code"


async def test_reset_verify_restricts_then_complete_returns_fresh(api: httpx.AsyncClient, database: db.Db) -> None:
    phone, _token = await holder(api, database)
    [user] = await database.query("SELECT id FROM users WHERE phone = $1", [phone])
    other = await create_session(database, user["id"], "app")
    await database.query("INSERT INTO devices (id, user_id, platform, token, environment) VALUES ('dev_1', $1, 'ios', $2, 'sandbox')", [user["id"], "a" * 64])
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "resetPassword"})
    verified = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "resetPassword"})
    assert verified.status_code == 201
    assert verified.json()["next"] == "setPassword"
    reset_token = verified.json()["session"]["token"]
    reset_headers = {"authorization": f"Bearer {reset_token}"}
    assert len(await resetting_sessions(database, user["id"])) == 1
    [other_row] = await database.query(
        "SELECT revoked_at FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')", [other["token"]]
    )
    assert other_row["revoked_at"] is not None
    [devices] = await database.query("SELECT count(*)::int AS n FROM devices WHERE user_id = $1", [user["id"]])
    assert devices["n"] == 0
    assert reason_of(await api.post(f"{ME}/password/proof", headers=reset_headers, json={"currentPassword": PASS})) == "403:setup_required"
    assert reason_of(await api.post(f"{AUTH}/password-reset", headers=reset_headers, json={"password": "short"})) == "422:weak_password"
    assert reason_of(await api.post(f"{AUTH}/password-reset", headers=reset_headers, json={"password": "password123"})) == "422:common_password"
    finished = await api.post(f"{AUTH}/password-reset", headers=reset_headers, json={"password": NEW})
    assert finished.status_code == 201
    assert sorted(finished.json()) == ["next", "session"]
    assert finished.json()["next"] == "done"
    assert finished.json()["session"]["token"] != reset_token
    assert len(await live_sessions(database, user["id"])) == 1
    assert await resetting_sessions(database, user["id"]) == []
    assert reason_of(await api.post(f"{AUTH}/password-reset", headers=reset_headers, json={"password": "another-new-pass-2"})) != "201:None"
    assert reason_of(await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": PASS})) == "400:wrong_password"
    signed = await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": NEW})
    assert signed.status_code == 201


async def test_complete_reset_refuses_an_ordinary_session(api: httpx.AsyncClient, database: db.Db) -> None:
    _phone, token = await holder(api, database)
    assert reason_of(await api.post(f"{AUTH}/password-reset", headers={"authorization": f"Bearer {token}"}, json={"password": NEW})) == "403:reset_required"


async def test_second_completion_is_refused_and_changes_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    phone, _ = await holder(api, database)
    [user] = await database.query("SELECT id FROM users WHERE phone = $1", [phone])
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "resetPassword"})
    verified = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "resetPassword"})
    reset_headers = {"authorization": f"Bearer {verified.json()['session']['token']}"}
    first = await api.post(f"{AUTH}/password-reset", headers=reset_headers, json={"password": "first-new-password-1"})
    assert first.status_code == 201
    before = await live_sessions(database, user["id"])
    second = await api.post(f"{AUTH}/password-reset", headers=reset_headers, json={"password": "second-new-password-2"})
    assert second.status_code != 201
    assert await live_sessions(database, user["id"]) == before
    assert (await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "first-new-password-1"})).status_code == 201
    assert reason_of(await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "second-new-password-2"})) == "400:wrong_password"


async def test_concurrent_completions_have_exactly_one_winner(api: httpx.AsyncClient, database: db.Db) -> None:
    for _ in range(5):
        await database.query("TRUNCATE auth_codes, auth_sessions, rate_limits CASCADE")
        phone = fresh_phone()
        token = await signup(api, phone, "Racy Resetter")
        headers = {"authorization": f"Bearer {token}"}
        await api.put(f"{ME}/password", headers=headers, json={"password": PASS, "currentPassword": "secret-pw-1"})
        await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "resetPassword"})
        verified = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "resetPassword"})
        reset_headers = {"authorization": f"Bearer {verified.json()['session']['token']}"}
        first, second = await asyncio.gather(
            api.post(f"{AUTH}/password-reset", headers=reset_headers, json={"password": "winner-one-password-1"}),
            api.post(f"{AUTH}/password-reset", headers=reset_headers, json={"password": "winner-two-password-2"}),
        )
        assert (first.status_code == 201) != (second.status_code == 201)
        [user] = await database.query("SELECT id FROM users WHERE phone = $1", [phone])
        assert len(await live_sessions(database, user["id"])) == 1
        winner = "winner-one-password-1" if first.status_code == 201 else "winner-two-password-2"
        loser = "winner-two-password-2" if first.status_code == 201 else "winner-one-password-1"
        assert (await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": winner})).status_code == 201
        assert reason_of(await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": loser})) == "400:wrong_password"


async def test_old_and_new_verifiers_cannot_spend_each_others_codes(api: httpx.AsyncClient, database: db.Db) -> None:
    phone, _ = await holder(api, database)
    for intent in ("signIn", "resetPassword"):
        await database.query("DELETE FROM auth_codes")
        await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": intent})
        assert reason_of(await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": REAL})) == "422:code_wrong"
    await database.query("DELETE FROM auth_codes")
    stranger = fresh_phone()
    await api.post(f"{AUTH}/start", json={"phone": stranger})
    assert reason_of(await api.post(f"{AUTH}/codes/verify", json={"phone": stranger, "code": REAL, "intent": "signUp"})) == "422:code_wrong"
    await database.query("DELETE FROM auth_codes")
    await api.post(f"{AUTH}/sign-in-codes", json={"phone": phone, "purpose": "signIn"})
    clock.pin(clock.now() + timedelta(seconds=31))
    try:
        await database.query("DELETE FROM rate_limits")
        await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "resetPassword"})
    finally:
        clock.pin(None)
    assert reason_of(await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "signIn"})) == "400:no_code"
    await database.query("DELETE FROM rate_limits")
    await database.query("DELETE FROM auth_codes")
    await api.post(f"{AUTH}/sign-in-codes", json={"phone": phone, "purpose": "signIn"})
    assert reason_of(await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "resetPassword"})) == "400:no_code"


async def test_reset_send_to_an_unknown_number_is_quietly_accepted(api: httpx.AsyncClient, database: db.Db) -> None:
    stranger = fresh_phone()
    sent = await api.post(f"{AUTH}/codes", json={"phone": stranger, "intent": "resetPassword"})
    assert sent.status_code == 200
    assert reason_of(await api.post(f"{AUTH}/codes/verify", json={"phone": stranger, "code": REAL, "intent": "resetPassword"})) == "422:code_wrong"
    assert reason_of(await api.post(f"{AUTH}/codes/verify", json={"phone": stranger, "code": REAL, "intent": "resetPassword"})) == "422:code_wrong"


async def test_expired_reset_code_is_told_apart(api: httpx.AsyncClient, database: db.Db) -> None:
    phone, _ = await holder(api, database)
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "resetPassword"})
    await database.query("UPDATE auth_codes SET expires_at = $1", [clock.now() - timedelta(seconds=1)])
    assert reason_of(await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "resetPassword"})) == "400:code_expired"


async def test_reset_wrong_codes_count_down(api: httpx.AsyncClient, database: db.Db) -> None:
    phone, _ = await holder(api, database)
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "resetPassword"})
    for left in (4, 3, 2, 1):
        bad = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": WRONG, "intent": "resetPassword"})
        assert reason_of(bad) == "422:code_wrong"
        assert bad.json()["error"]["details"]["attemptsLeft"] == left
    assert reason_of(await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": WRONG, "intent": "resetPassword"})) == "422:too_many_attempts"
    assert reason_of(await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": WRONG, "intent": "resetPassword"})) == "400:too_many_attempts"


async def test_failed_text_keeps_the_row_and_resend_recovers(api: httpx.AsyncClient, database: db.Db) -> None:

    phone, _ = await holder(api, database)

    async def fail(to: str, body: str) -> bool:
        raise RuntimeError("Twilio 500")

    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        with patch("app.domains.accounts.service.codes.send_sms", side_effect=fail):
            answer = await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signIn"})
    finally:
        settings.override(base_env())
    assert answer.status_code == 200, answer.text[:200]
    assert answer.json()["attemptsLeft"] == 5
    [row] = await database.query("SELECT purpose FROM auth_codes WHERE phone = $1", [phone])
    assert row["purpose"] == "signIn"
    await database.query("DELETE FROM rate_limits")
    again = await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signIn"})
    assert again.status_code == 200, again.text[:200]


async def test_exhausted_budget_refuses_sends_but_keeps_rows(api: httpx.AsyncClient, database: db.Db) -> None:

    phone, _ = await holder(api, database)
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:day', now(), 1000)")
    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        answer = await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signIn"})
    finally:
        settings.override(base_env())
    assert reason_of(answer) == "503:auth_unavailable"


async def test_send_outside_a_request_scope_fails_the_same_way(api: httpx.AsyncClient, database: db.Db) -> None:

    phone, _ = await holder(api, database)

    def broken(name: str, work: Any) -> None:
        work.close()
        raise RuntimeError("no scope")

    with patch("app.domains.accounts.service.codes.background.after", side_effect=broken):
        answer = await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signIn"})
    assert reason_of(answer) == "503:auth_unavailable"


async def test_complete_reset_needs_a_reset_session(api: httpx.AsyncClient, database: db.Db) -> None:
    assert (await api.post(f"{AUTH}/password-reset", json={"password": NEW})).status_code == 401
    _, token = await holder(api, database)
    headers = {"authorization": f"Bearer {token}"}
    assert reason_of(await api.post(f"{AUTH}/password-reset", headers=headers, json={"password": NEW})) == "403:reset_required"
