import asyncio
from datetime import timedelta
from unittest.mock import patch

import httpx

from app.core import background, clock, db, settings
from tests.api.people import delete_account
from tests.stories.conftest import base_env, fresh_phone, onboard_player, signup

AUTH = "/v1/auth"
ME = "/v1/me"
REAL = "000000"
WRONG = "111111"


def reason_of(response: httpx.Response) -> str:
    body = response.json()
    error = body.get("error", {})
    details = error.get("details") or {}
    return f"{response.status_code}:{details.get('reason', error.get('code'))}"


async def test_wrong_codes_count_down_then_lock_out(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    await api.post(f"{AUTH}/start", json={"phone": phone})
    for left in (4, 3, 2, 1):
        bad = await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": WRONG})
        assert reason_of(bad) == "422:code_wrong"
        assert bad.json()["error"]["details"]["attemptsLeft"] == left
    locked = await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": WRONG})
    assert reason_of(locked) == "422:too_many_attempts"
    assert locked.json()["error"]["details"]["attemptsLeft"] == 0
    proven = await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": REAL})
    assert reason_of(proven).endswith(":too_many_attempts")


async def test_expired_code_and_unknown_number(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    await api.post(f"{AUTH}/start", json={"phone": phone})
    assert reason_of(await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": fresh_phone(), "code": REAL})) == "400:no_code"
    await database.query("UPDATE auth_codes SET expires_at = $1", [clock.now() - timedelta(seconds=1)])
    assert reason_of(await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": REAL})) == "400:code_expired"


async def test_codes_are_hashed_and_never_returned(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    started = await api.post(f"{AUTH}/start", json={"phone": phone})
    assert REAL not in started.text
    [row] = await database.query("SELECT code_hash FROM auth_codes")
    assert REAL not in row["code_hash"]
    assert len(row["code_hash"]) == 64


async def test_resend_waits_thirty_seconds(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    await api.post(f"{AUTH}/start", json={"phone": phone})
    again = await api.post(f"{AUTH}/start", json={"phone": phone})
    assert reason_of(again) == "429:resend_too_soon"
    assert reason_of(await api.post(f"{AUTH}/sign-in-codes", json={"phone": phone, "purpose": "signIn"})) == "422:no_account"


async def test_bad_number_fails_fast(api: httpx.AsyncClient, database: db.Db) -> None:
    assert reason_of(await api.post(f"{AUTH}/start", json={"phone": "12"})) == "422:invalid_phone"
    assert reason_of(await api.post(f"{AUTH}/codes", json={"phone": "+442071838750", "intent": "signUp"})) == "422:phone_not_supported"


async def test_signup_code_makes_no_account_until_finished(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    [before] = await database.query("SELECT count(*)::int AS n FROM users")
    sent = await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signUp"})
    assert sent.status_code in (200, 201)
    proven = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "signUp"})
    assert sorted(proven.json()) == ["completionToken", "expiresAt"]
    [same] = await database.query("SELECT count(*)::int AS n FROM users")
    assert same["n"] == before["n"]
    weak = await api.post(f"{AUTH}/sign-up", json={"completionToken": proven.json()["completionToken"], "displayName": "N", "password": "short"})
    assert reason_of(weak) == "422:weak_password"
    bad_token = proven.json()["completionToken"][:-2] + "xx"
    body = {"completionToken": bad_token, "displayName": "Nia Newcomer", "password": "a-long-pass-phrase-9"}
    assert reason_of(await api.post(f"{AUTH}/sign-up", json=body)) == "400:code_expired"


async def test_signup_token_is_single_use(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signUp"})
    proven = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "signUp"})
    body = {"completionToken": proven.json()["completionToken"], "displayName": "Nia Newcomer", "password": "a-long-pass-phrase-9"}
    done = await api.post(f"{AUTH}/sign-up", json=body)
    assert done.status_code == 201
    assert done.json()["next"] == "setup"
    again = await api.post(f"{AUTH}/sign-up", json=body)
    assert reason_of(again) == "409:sign_up_unavailable"


async def test_code_for_one_purpose_never_completes_another(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    await api.post(f"{AUTH}/start", json={"phone": phone})
    for intent in ("signUp", "signIn", "resetPassword"):
        sent = await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": intent})
        assert sent.status_code in (200, 201)
        [before] = await database.query("SELECT count(*)::int AS n FROM auth_sessions")
        for other in ("signUp", "signIn", "resetPassword"):
            if other == intent:
                continue
            answer = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": other})
            assert reason_of(answer) == "400:no_code"
        [after] = await database.query("SELECT count(*)::int AS n FROM auth_sessions")
        assert after["n"] == before["n"]
        await database.query("DELETE FROM auth_codes")
        await database.query("DELETE FROM rate_limits")


async def test_wrong_password_and_unknown_number_are_one_answer(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    token = await signup(api, phone, "Maya Chen")
    headers = {"authorization": f"Bearer {token}"}
    await api.post("/v1/me/password", headers=headers, json={"password": "a-long-pass-phrase-9"})
    known = await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "not-the-password-1"})
    unknown = await api.post(f"{AUTH}/sign-in", json={"phone": fresh_phone(), "password": "not-the-password-1"})
    assert reason_of(known) == "400:wrong_password"
    assert reason_of(unknown) == "400:wrong_password"
    known_details = dict(known.json()["error"]["details"])
    unknown_details = dict(unknown.json()["error"]["details"])
    known_details.pop("attemptsLeft", None)
    unknown_details.pop("attemptsLeft", None)
    assert known_details == unknown_details


async def test_two_correct_verifies_at_once_make_one_session(api: httpx.AsyncClient, database: db.Db) -> None:
    for _ in range(3):
        await database.query("TRUNCATE auth_codes, auth_sessions, rate_limits CASCADE")
        phone = fresh_phone()
        token = await signup(api, phone, "Maya Chen")
        headers = {"authorization": f"Bearer {token}"}
        await api.post("/v1/me/password", headers=headers, json={"password": "a-long-pass-phrase-9"})
        await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signIn"})
        first, second = await asyncio.gather(
            api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "signIn"}),
            api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "signIn"}),
        )
        assert sorted([first.status_code, second.status_code]) == [201, 400]
        bad = first if first.status_code == 400 else second
        assert reason_of(bad) == "400:no_code"


async def test_capped_code_does_not_lock_another_number(api: httpx.AsyncClient, database: db.Db) -> None:
    first = fresh_phone()
    second = fresh_phone()
    await api.post(f"{AUTH}/start", json={"phone": first})
    await api.post(f"{AUTH}/start", json={"phone": second})
    for _ in range(4):
        assert reason_of(await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": first, "code": "111111"})) == "422:code_wrong"
    assert reason_of(await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": first, "code": "111111"})) == "422:too_many_attempts"
    assert reason_of(await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": first, "code": REAL})) == "400:too_many_attempts"
    done = await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": second, "code": REAL})
    assert done.status_code == 201


async def test_locked_code_succeeds_after_the_cooldown(api: httpx.AsyncClient, database: db.Db) -> None:
    first = fresh_phone()
    second = fresh_phone()
    await api.post(f"{AUTH}/start", json={"phone": first})
    await api.post(f"{AUTH}/start", json={"phone": second})
    for _ in range(4):
        await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": first, "code": "111111"})
    assert reason_of(await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": first, "code": "111111"})) == "422:too_many_attempts"
    assert reason_of(await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": first, "code": REAL})) == "400:too_many_attempts"
    await api.post(f"{AUTH}/codes", json={"phone": second, "intent": "signIn"})
    assert reason_of(await api.post(f"{AUTH}/codes/verify", json={"phone": second, "code": "111111", "intent": "signIn"})) == "422:code_wrong"
    await database.query("DELETE FROM rate_limits")
    clock.pin(clock.now() + timedelta(seconds=31))
    try:
        again = await api.post(f"{AUTH}/start", json={"phone": first})
        assert again.status_code in (200, 201), again.text[:200]
    finally:
        clock.pin(None)
    assert (await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": first, "code": REAL})).status_code == 201


def live_env() -> dict[str, str]:

    return {**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"}


async def test_legacy_code_resend_gate(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    await signup(api, phone, "Rita Resender")
    first = await api.post(f"{AUTH}/sign-in-codes", json={"phone": phone, "purpose": "signIn"})
    assert first.status_code in (200, 201), first.text[:200]
    again = await api.post(f"{AUTH}/sign-in-codes", json={"phone": phone, "purpose": "signIn"})
    assert reason_of(again) == "429:resend_too_soon"
    assert again.json()["error"]["details"]["resendAt"] > clock.iso(clock.now())


async def test_ten_wrong_codes_in_a_day_lock_legacy_verifies(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signUp"})
    assert (await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": "452683", "intent": "signIn"})).status_code == 201
    clock.pin(clock.now() + timedelta(seconds=31))
    try:
        assert (await api.post(f"{AUTH}/sign-in-codes", json={"phone": phone, "purpose": "signIn"})).status_code == 200
    finally:
        clock.pin(None)
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 10)", [f"auth-code:wrong:{phone}"])
    locked = await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": REAL})
    assert reason_of(locked) == "429:code_locked"
    assert locked.json()["error"]["details"]["retryAt"] > clock.iso(clock.now())
    clock.pin(clock.now() + timedelta(seconds=65))
    try:
        resend = await api.post(f"{AUTH}/sign-in-codes", json={"phone": phone, "purpose": "signIn"})
    finally:
        clock.pin(None)
    assert reason_of(resend) == "429:code_locked"
    other = fresh_phone()
    await api.post(f"{AUTH}/codes", json={"phone": other, "intent": "signUp"})
    assert (await api.post(f"{AUTH}/codes/verify", json={"phone": other, "code": "452683", "intent": "signIn"})).status_code == 201
    clock.pin(clock.now() + timedelta(seconds=31))
    try:
        assert (await api.post(f"{AUTH}/sign-in-codes", json={"phone": other, "purpose": "signIn"})).status_code == 200
    finally:
        clock.pin(None)
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 9)", [f"auth-code:wrong:{other}"])
    tenth = await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": other, "code": WRONG})
    assert reason_of(tenth) == "429:code_locked"
    [rows] = await database.query("SELECT count(*)::int AS n FROM auth_codes WHERE phone = $1", [other])
    assert rows["n"] == 0


async def test_ten_wrong_codes_in_a_day_lock_intent_verifies(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signIn"})
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 10)", [f"auth-code:wrong:{phone}"])
    await database.query("DELETE FROM rate_limits WHERE key LIKE 'intent-resend:%'")
    assert reason_of(await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signIn"})) == "429:code_locked"
    locked = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "signIn"})
    assert reason_of(locked) == "429:code_locked"
    assert locked.json()["error"]["details"]["retryAt"] > clock.iso(clock.now())
    other = fresh_phone()
    await api.post(f"{AUTH}/codes", json={"phone": other, "intent": "signIn"})
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 9)", [f"auth-code:wrong:{other}"])
    tenth = await api.post(f"{AUTH}/codes/verify", json={"phone": other, "code": WRONG, "intent": "signIn"})
    assert reason_of(tenth) == "429:code_locked"
    [rows] = await database.query("SELECT count(*)::int AS n FROM auth_codes WHERE phone = $1", [other])
    assert rows["n"] == 0


async def test_household_ips_share_one_limit_but_loopback_does_not(api: httpx.AsyncClient, database: db.Db) -> None:
    far = {"x-real-ip": "10.0.9.9"}
    for _ in range(60):
        sent = await api.post(f"{AUTH}/start", json={"phone": fresh_phone()}, headers=far)
        assert sent.status_code == 200, sent.text[:200]
    capped = await api.post(f"{AUTH}/start", json={"phone": fresh_phone()}, headers=far)
    assert reason_of(capped) == "429:rate_limited"
    assert capped.json()["error"]["details"]["retryAt"] > clock.iso(clock.now())
    for _ in range(8):
        local = await api.post(f"{AUTH}/start", json={"phone": fresh_phone()})
        assert local.status_code == 200, local.text[:200]


async def test_legacy_outcomes_beside_the_new_ones(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    started = await api.post(f"{AUTH}/start", json={"phone": phone})
    assert started.json()["step"] == "code"
    done = await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": REAL})
    assert done.json()["next"] == "setPassword"
    holder = fresh_phone()
    token = await signup(api, holder, "Hilda Holder")
    await api.put(f"{ME}/password", headers={"authorization": f"Bearer {token}"}, json={"password": "a-long-pass-phrase-9", "currentPassword": "secret-pw-1"})
    assert (await api.post(f"{AUTH}/start", json={"phone": holder})).json()["step"] == "password"
    assert reason_of(await api.post(f"{AUTH}/sign-in-codes", json={"phone": fresh_phone(), "purpose": "signIn"})) == "422:no_account"


async def test_nulls_behave_like_unset_flags(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    await api.post(f"{AUTH}/start", json={"phone": phone})
    null_code = await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone, "code": None})
    missing_code = await api.post(f"{AUTH}/sign-in-codes/verify", json={"phone": phone})
    assert reason_of(null_code) == reason_of(missing_code) == "422:invalid_input"
    assert null_code.json()["error"]["details"]["fields"] == [{"path": "code", "message": "Check this field."}]
    assert missing_code.json()["error"]["details"]["fields"] == [{"path": "code", "message": "Required"}]
    null_intent = await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": None})
    missing_intent = await api.post(f"{AUTH}/codes", json={"phone": phone})
    assert reason_of(null_intent) == reason_of(missing_intent) == "422:invalid_input"
    assert null_intent.json()["error"]["details"]["fields"] == [{"path": "intent", "message": "Check this field."}]
    assert missing_intent.json()["error"]["details"]["fields"] == [{"path": "intent", "message": "Required"}]


async def test_signup_completions_race_to_one_account(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signUp"})
    proven = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "signUp"})
    token = proven.json()["completionToken"]
    first, second = await asyncio.gather(
        api.post(f"{AUTH}/sign-up", json={"completionToken": token, "displayName": "Pat", "password": "a-long-pass-phrase-9"}),
        api.post(f"{AUTH}/sign-up", json={"completionToken": token, "displayName": "Pat", "password": "a-long-pass-phrase-9"}),
    )
    assert sorted([first.status_code, second.status_code]) == [201, 409]
    [users] = await database.query("SELECT count(*)::int AS n FROM users WHERE phone = $1", [phone])
    assert users["n"] == 1


async def test_signup_never_displaces_a_verified_account(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signUp"})
    proven = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "signUp"})
    token = proven.json()["completionToken"]
    holder = fresh_phone()
    await signup(api, holder, "Victor Verified")
    await database.query("UPDATE users SET phone = $2 WHERE phone = $1", [holder, phone])
    [before] = await database.query("SELECT id, display_name AS name, password_hash AS hash, phone FROM users WHERE phone = $1", [phone])
    refused = await api.post(f"{AUTH}/sign-up", json={"completionToken": token, "displayName": "Intruder Person", "password": "a-long-pass-phrase-9"})
    assert reason_of(refused) == "409:sign_up_unavailable"
    [same] = await database.query("SELECT display_name AS name, password_hash AS hash, phone FROM users WHERE id = $1", [before["id"]])
    assert (same["name"], same["hash"], same["phone"]) == (before["name"], before["hash"], before["phone"])
    await database.query("UPDATE users SET phone_verified_at = NULL WHERE id = $1", [before["id"]])
    await database.query("DELETE FROM auth_codes")
    await database.query("DELETE FROM rate_limits")
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signUp"})
    again = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "signUp"})
    done = await api.post(
        f"{AUTH}/sign-up", json={"completionToken": again.json()["completionToken"], "displayName": "Rita Real", "password": "a-long-pass-phrase-9"}
    )
    assert done.json()["next"] == "setup"
    [released] = await database.query("SELECT phone FROM users WHERE id = $1", [before["id"]])
    assert released["phone"] is None


async def test_captured_token_cannot_recreate_a_deleted_account(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signUp"})
    proven = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "signUp"})
    token = proven.json()["completionToken"]
    done = await api.post(f"{AUTH}/sign-up", json={"completionToken": token, "displayName": "Nia Newcomer", "password": "a-long-pass-phrase-9"})
    deleted = await delete_account(api, {"authorization": f"Bearer {done.json()['session']['token']}"})
    assert deleted.json() == {"deleted": True}
    replay = await api.post(f"{AUTH}/sign-up", json={"completionToken": token, "displayName": "Nia Newcomer", "password": "a-long-pass-phrase-9"})
    assert reason_of(replay) == "409:sign_up_unavailable"
    [users] = await database.query("SELECT count(*)::int AS n FROM users")
    assert users["n"] == 1


async def test_intent_texts_carry_their_purpose_wording(api: httpx.AsyncClient, database: db.Db) -> None:

    holder = fresh_phone()
    await signup(api, holder, "Wendy Wording")
    bodies: list[str] = []

    async def capture(to: str, body: str) -> bool:
        bodies.append(body)
        return True

    settings.override(live_env())
    try:
        with patch("app.domains.accounts.service.codes.send_sms", side_effect=capture):
            assert (await api.post(f"{AUTH}/codes", json={"phone": fresh_phone(), "intent": "signUp"})).status_code == 200
            assert (await api.post(f"{AUTH}/codes", json={"phone": holder, "intent": "signIn"})).status_code == 200
            assert (await api.post(f"{AUTH}/codes", json={"phone": holder, "intent": "resetPassword"})).status_code == 200
    finally:
        settings.override(base_env())
    assert len(bodies) == 3
    assert "sign-up code" in bodies[0] and "10 minutes" in bodies[0]
    assert "sign-in code" in bodies[1]
    assert "password reset code" in bodies[2]


async def test_legacy_text_is_random_hashed_and_unreturned(api: httpx.AsyncClient, database: db.Db) -> None:

    seen: list[str] = []

    async def capture(to: str, body: str) -> bool:
        seen.append(body)
        return True

    settings.override(live_env())
    try:
        with patch("app.domains.accounts.service.codes.send_sms", side_effect=capture):
            sent = await api.post(f"{AUTH}/start", json={"phone": fresh_phone()})
    finally:
        settings.override(base_env())
    assert sent.status_code == 200, sent.text[:200]
    assert len(seen) == 1 and "000000" not in seen[0]
    assert "000000" not in sent.text
    [row] = await database.query("SELECT code_hash AS hash FROM auth_codes")
    assert row["hash"] != "000000" and len(row["hash"]) == 64


async def test_legacy_text_failure_is_unavailable_and_saves_nothing(api: httpx.AsyncClient, database: db.Db) -> None:

    async def fail(to: str, body: str) -> bool:
        return False

    settings.override(live_env())
    try:
        with patch("app.domains.accounts.service.codes.send_sms", side_effect=fail):
            answer = await api.post(f"{AUTH}/start", json={"phone": fresh_phone()})
    finally:
        settings.override(base_env())
    assert reason_of(answer) == "503:auth_unavailable"
    [rows] = await database.query("SELECT count(*)::int AS n FROM auth_codes")
    assert rows["n"] == 0


async def test_password_pause_warns_then_lasts(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    token = await signup(api, phone, "Paul Pauser")
    headers = {"authorization": f"Bearer {token}"}
    await api.put(f"{ME}/password", headers=headers, json={"password": "a-long-pass-phrase-9", "currentPassword": "secret-pw-1"})
    for _ in range(10):
        bad = await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "wrong-wrong-1"})
        assert reason_of(bad) == "400:wrong_password"
    paused = await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "wrong-wrong-1"})
    assert reason_of(paused) == "429:rate_limited"
    assert paused.json()["error"]["details"]["retryAt"] > clock.iso(clock.now())
    assert await password_works(api, phone, "wrong-wrong-1") is False


async def password_works(api: httpx.AsyncClient, phone: str, password: str) -> bool:
    return (await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": password})).status_code == 201


async def test_browser_signup_sets_the_cookie_not_the_session(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signUp"})
    proven = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "signUp"})
    plain = await api.post(
        f"{AUTH}/sign-up", json={"completionToken": proven.json()["completionToken"], "displayName": "Pat", "password": "a-long-pass-phrase-9"}
    )
    assert plain.headers.get("set-cookie") is None
    assert plain.json()["session"]["token"] is not None
    other = fresh_phone()
    await api.post(f"{AUTH}/codes", json={"phone": other, "intent": "signUp"})
    other_proven = await api.post(f"{AUTH}/codes/verify", json={"phone": other, "code": REAL, "intent": "signUp"})
    web = await api.post(
        f"{AUTH}/sign-up",
        json={"completionToken": other_proven.json()["completionToken"], "displayName": "Wen", "password": "a-long-pass-phrase-9"},
        headers={"origin": "http://localhost:3000"},
    )
    assert web.json()["session"] is None
    assert (web.headers.get("set-cookie") or "").startswith("vamo_session=")


async def test_session_is_null_without_a_known_token(api: httpx.AsyncClient, database: db.Db) -> None:
    assert (await api.get(f"{AUTH}/session")).json() is None
    assert (await api.get(f"{AUTH}/session", headers={"authorization": "Bearer bad"})).json() is None


async def test_password_signins_share_one_ip_limit(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    token = await signup(api, phone, "Ivy Ips")
    headers = {"authorization": f"Bearer {token}"}
    await api.put(f"{ME}/password", headers=headers, json={"password": "a-long-pass-phrase-9", "currentPassword": "secret-pw-1"})
    far = {"x-real-ip": "10.0.7.7"}
    for _ in range(120):
        assert (await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "a-long-pass-phrase-9"}, headers=far)).status_code == 201
    capped = await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "a-long-pass-phrase-9"}, headers=far)
    assert reason_of(capped) == "429:rate_limited"


async def test_legacy_budget_exhaustion_sends_nothing(api: httpx.AsyncClient, database: db.Db) -> None:

    async def capture(to: str, body: str) -> bool:
        return True

    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:day', now(), 799)")
        with patch("app.domains.accounts.service.codes.send_sms", side_effect=capture):
            assert (await api.post(f"{AUTH}/start", json={"phone": fresh_phone()})).status_code == 200
        await database.query(
            "INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:day', now(), 1000) ON CONFLICT (key) DO UPDATE SET count = 1000"
        )
        with patch("app.domains.accounts.service.codes.send_sms", side_effect=capture):
            refused = await api.post(f"{AUTH}/start", json={"phone": fresh_phone()})
        assert reason_of(refused) == "503:auth_unavailable"
    finally:
        settings.override(base_env())
    [rows] = await database.query("SELECT count(*)::int AS n FROM auth_codes")
    assert rows["n"] == 1


async def test_legacy_sms_raise_sends_nothing(api: httpx.AsyncClient, database: db.Db) -> None:

    async def boom(to: str, body: str) -> bool:
        raise RuntimeError("Twilio 500")

    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        with patch("app.domains.accounts.service.codes.send_sms", side_effect=boom):
            answer = await api.post(f"{AUTH}/start", json={"phone": fresh_phone()})
    finally:
        settings.override(base_env())
    assert reason_of(answer) == "503:auth_unavailable"
    [rows] = await database.query("SELECT count(*)::int AS n FROM auth_codes")
    assert rows["n"] == 0


async def test_intent_resend_waits(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signIn"})
    again = await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signIn"})
    assert reason_of(again) == "429:resend_too_soon"
    assert again.json()["error"]["details"]["resendAt"] > clock.iso(clock.now())


async def test_intent_sms_false_keeps_the_row(api: httpx.AsyncClient, database: db.Db) -> None:

    calls: list = []

    async def fail(to: str, body: str) -> bool:
        calls.append(to)
        return False

    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        with patch("app.domains.accounts.service.codes.send_sms", side_effect=fail):
            answer = await api.post(f"{AUTH}/codes", json={"phone": fresh_phone(), "intent": "signUp"})
    finally:
        settings.override(base_env())
    assert answer.status_code == 200, answer.text[:200]
    assert len(calls) == 1
    [rows] = await database.query("SELECT count(*)::int AS n FROM auth_codes")
    assert rows["n"] == 1


async def test_malformed_completion_tokens_are_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    body = {"displayName": "Nia Newcomer", "password": "a-long-pass-phrase-9"}
    assert reason_of(await api.post(f"{AUTH}/sign-up", json={**body, "completionToken": "a-token-without-a-dot-at-all"})) == "400:code_expired"
    assert reason_of(await api.post(f"{AUTH}/sign-up", json={**body, "completionToken": "!!!not-base64!!!.deadbeefcafe"})) == "400:code_expired"


async def test_signup_code_cannot_open_an_existing_account(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signUp"})
    assert (await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": "452683", "intent": "signIn"})).status_code == 201
    taken = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "signUp"})
    assert reason_of(taken) == "400:no_code"


async def test_deleted_accounts_cannot_sign_in_with_old_codes(api: httpx.AsyncClient, database: db.Db) -> None:

    phone = fresh_phone()
    token = await signup(api, phone, "Gone Holder")
    headers = {"authorization": f"Bearer {token}"}
    await api.put(f"{ME}/password", headers=headers, json={"password": "a-long-pass-phrase-9", "currentPassword": "secret-pw-1"})
    await onboard_player(api, token, "Gone Holder")
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signIn"})
    deleted = await delete_account(api, headers)
    assert deleted.json() == {"deleted": True}
    assert reason_of(await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "signIn"})) == "400:no_code"


async def test_intent_budget_exhaustion_sends_nothing(api: httpx.AsyncClient, database: db.Db) -> None:

    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:day', now(), 1000)")
        refused = await api.post(f"{AUTH}/codes", json={"phone": fresh_phone(), "intent": "signUp"})
    finally:
        settings.override(base_env())
    assert reason_of(refused) == "503:auth_unavailable"
    [rows] = await database.query("SELECT count(*)::int AS n FROM auth_codes")
    assert rows["n"] == 0


async def test_intent_budget_race_keeps_the_row(api: httpx.AsyncClient, database: db.Db) -> None:

    held: dict = {}
    calls: list = []

    def hold(name: str, work) -> None:
        if name == "send-intent-sms":
            held["deliver"] = work
        else:
            work.close()

    async def fail_sms(to: str, body: str) -> bool:
        calls.append(to)
        return False

    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        with patch.object(background, "after", side_effect=hold):
            answer = await api.post(f"{AUTH}/codes", json={"phone": fresh_phone(), "intent": "signUp"})
        assert answer.status_code == 200, answer.text[:200]
        await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:day', now(), 1000)")
        with patch("app.domains.accounts.service.codes.send_sms", side_effect=fail_sms):
            await held["deliver"]
    finally:
        settings.override(base_env())
    assert calls == []
    [rows] = await database.query("SELECT count(*)::int AS n FROM auth_codes")
    assert rows["n"] == 1


async def test_intent_sms_raise_keeps_the_row(api: httpx.AsyncClient, database: db.Db) -> None:

    calls: list = []

    async def boom(to: str, body: str) -> bool:
        calls.append(to)
        raise RuntimeError("Twilio 500")

    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        with patch("app.domains.accounts.service.codes.send_sms", side_effect=boom):
            answer = await api.post(f"{AUTH}/codes", json={"phone": fresh_phone(), "intent": "signUp"})
    finally:
        settings.override(base_env())
    assert answer.status_code == 200, answer.text[:200]
    assert len(calls) == 1
    [rows] = await database.query("SELECT count(*)::int AS n FROM auth_codes")
    assert rows["n"] == 1


async def test_intent_dispatch_failure_is_unavailable(api: httpx.AsyncClient, database: db.Db) -> None:

    def down(name: str, work) -> None:
        work.close()
        raise RuntimeError("queue down")

    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        with patch.object(background, "after", side_effect=down):
            answer = await api.post(f"{AUTH}/codes", json={"phone": fresh_phone(), "intent": "signUp"})
    finally:
        settings.override(base_env())
    assert reason_of(answer) == "503:auth_unavailable"
    [rows] = await database.query("SELECT count(*)::int AS n FROM auth_codes")
    assert rows["n"] == 1


async def test_legacy_password_change_checks_the_current_one(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    token = await signup(api, phone, "Lena Legacy")
    headers = {"authorization": f"Bearer {token}"}
    assert reason_of(await api.put(f"{ME}/password", headers=headers, json={"password": "a-long-pass-phrase-9", "currentPassword": "wrong-wrong-1"})) == (
        "422:wrong_password"
    )
    assert reason_of(await api.put(f"{ME}/password", headers=headers, json={"password": "a-long-pass-phrase-9"})) == "422:current_password_required"
    assert (await api.put(f"{ME}/password", headers=headers, json={"password": "a-long-pass-phrase-9", "currentPassword": "secret-pw-1"})).status_code == 200


async def test_signup_complete_conflicts_with_an_existing_account(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signUp"})
    proven = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "signUp"})
    assert (await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": "452683", "intent": "signIn"})).status_code == 201
    taken = await api.post(
        f"{AUTH}/sign-up", json={"completionToken": proven.json()["completionToken"], "displayName": "Connie", "password": "a-long-pass-phrase-9"}
    )
    assert reason_of(taken) == "409:sign_up_unavailable"
    [users] = await database.query("SELECT count(*)::int AS n FROM users WHERE phone = $1", [phone])
    assert users["n"] == 1


async def test_busy_hour_elsewhere_leaves_new_numbers_alone(api: httpx.AsyncClient, database: db.Db) -> None:
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ('phone-code:all', now(), 100000)")
    assert (await api.post(f"{AUTH}/start", json={"phone": fresh_phone()})).status_code == 200


async def test_password_change_during_reset_needs_no_current_one(api: httpx.AsyncClient, database: db.Db) -> None:

    phone = fresh_phone()
    token = await signup(api, phone, "Reset Rita")
    headers = {"authorization": f"Bearer {token}"}
    await api.put(f"{ME}/password", headers=headers, json={"password": "a-long-pass-phrase-9", "currentPassword": "secret-pw-1"})
    await onboard_player(api, token, "Reset Rita")
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "resetPassword"})
    restricted = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "resetPassword"})
    resetting = {"authorization": f"Bearer {restricted.json()['session']['token']}"}
    done = await api.put(f"{ME}/password", headers=resetting, json={"password": "brand-new-pass-1"})
    assert (done.status_code, done.json()["next"]) == (200, "done")
    assert (await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "brand-new-pass-1"})).status_code == 201
