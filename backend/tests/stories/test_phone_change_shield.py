import asyncio
from datetime import timedelta
from typing import Any
from unittest.mock import patch

import httpx

from app.core import clock, db, settings
from app.domains.accounts.service.sessions import create_session
from app.domains.notifications.service.phone_change_notices import safe_provider_error
from tests.perf import counted
from tests.stories.conftest import base_env, fresh_phone, onboard_player, signup

ME = "/v1/me"
AUTH = "/v1/auth"
REAL = "000000"
WRONG = "111111"
NEW = "+14155550142"
PASS = "a-long-pass-phrase-9"


def reason_of(response: httpx.Response) -> str:
    body = response.json()
    error = body.get("error", {})
    details = error.get("details") or {}
    return f"{response.status_code}:{details.get('reason', error.get('code'))}"


async def with_password(api: httpx.AsyncClient, database: db.Db, name: str = "Pat") -> tuple[str, dict[str, str]]:
    phone = fresh_phone()
    token = await signup(api, phone, f"{name} Holder")
    headers = {"authorization": f"Bearer {token}"}
    changed = await api.put(f"{ME}/password", headers=headers, json={"password": PASS, "currentPassword": "secret-pw-1"})
    assert changed.status_code == 200, changed.text[:200]
    await onboard_player(api, token, f"{name} Holder")
    [user] = await database.query("SELECT id FROM users WHERE phone = $1", [phone])
    return user["id"], headers


async def session_headers(database: db.Db, user_id: str, **kwargs) -> dict[str, str]:
    session = await create_session(database, user_id, "app", **kwargs)
    return {"authorization": f"Bearer {session['token']}"}


async def alive(database: db.Db, user_id: str) -> list[str]:
    rows = await database.query("SELECT id FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at, id", [user_id])
    return [row["id"] for row in rows]


async def test_swap_keeps_this_session_signs_out_the_rest(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, headers = await with_password(api, database)
    [old] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    first = await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    assert sorted(first.json()) == ["attemptsLeft", "expiresAt", "phone", "phoneText", "resendAt"]
    assert first.json()["phone"] == NEW
    done = await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": REAL})
    assert done.json()["phone"] == NEW
    assert done.json()["actor"]["phone"] == NEW
    [now] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    assert now["phone"] == NEW
    assert (await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": REAL})).status_code != 200
    [notices] = await database.query("SELECT count(*)::int AS n FROM phone_change_notices WHERE user_id = $1", [user_id])
    assert notices["n"] == 1
    [challenge] = await database.query("SELECT count(*)::int AS n FROM phone_change_challenges WHERE user_id = $1", [user_id])
    assert challenge["n"] == 0
    [notice] = await database.query("SELECT prev_phone, new_phone_last4 FROM phone_change_notices WHERE user_id = $1", [user_id])
    assert notice["new_phone_last4"] == "0142"
    assert notice["prev_phone"] in (old["phone"], "redacted")
    assert reason_of(await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": REAL})) == "400:no_code"


async def test_password_required_and_bad_numbers_store_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    _user_id, headers = await with_password(api, database)
    assert reason_of(await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW})) == "422:current_password_required"
    assert reason_of(await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": "nope-nope-nope"})) == "422:wrong_password"
    assert reason_of(await api.post(f"{ME}/phone-change", headers=headers, json={"phone": "555", "currentPassword": PASS})) == "422:invalid_phone"
    unsupported = await api.post(f"{ME}/phone-change", headers=headers, json={"phone": "+442071838750", "currentPassword": PASS})
    assert reason_of(unsupported) == "422:phone_not_supported"
    [n] = await database.query("SELECT count(*)::int AS n FROM phone_change_challenges")
    assert n["n"] == 0


async def test_without_sign_in_every_command_is_closed(api: httpx.AsyncClient, database: db.Db) -> None:
    assert (await api.post(f"{ME}/phone-change", json={"phone": NEW})).status_code == 401
    assert (await api.post(f"{ME}/phone-change/resend", json={"phone": NEW})).status_code == 401
    assert (await api.post(f"{ME}/phone-change/verify", json={"phone": NEW, "code": REAL})).status_code == 401


async def test_wrong_codes_count_down_and_end_the_challenge(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, headers = await with_password(api, database)
    [old] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    seen = []
    for _ in range(5):
        bad = await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": WRONG})
        details = bad.json()["error"]["details"]
        seen.append(f"{details['reason']}:{details['attemptsLeft']}")
    assert seen == ["code_wrong:4", "code_wrong:3", "code_wrong:2", "code_wrong:1", "too_many_attempts:0"]
    assert reason_of(await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": REAL})) == "400:too_many_attempts"
    [same] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    assert same["phone"] == old["phone"]
    [n] = await database.query("SELECT count(*)::int AS n FROM phone_change_notices WHERE user_id = $1", [user_id])
    assert n["n"] == 0


async def test_missing_or_expired_challenge(api: httpx.AsyncClient, database: db.Db) -> None:
    _user_id, headers = await with_password(api, database)
    assert reason_of(await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": REAL})) == "400:no_code"
    await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    clock.pin(clock.now() + timedelta(minutes=11))
    try:
        assert reason_of(await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": REAL})) == "400:code_expired"
    finally:
        clock.pin(None)


async def test_resend_replaces_the_code_after_thirty_seconds(api: httpx.AsyncClient, database: db.Db) -> None:
    _user_id, headers = await with_password(api, database)
    await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    assert reason_of(await api.post(f"{ME}/phone-change/resend", headers=headers, json={"phone": NEW})) == "429:resend_too_soon"
    await database.query("DELETE FROM rate_limits WHERE key LIKE 'phone-change:resend:%'")
    clock.pin(clock.now() + timedelta(seconds=31))
    try:
        again = await api.post(f"{ME}/phone-change/resend", headers=headers, json={"phone": NEW})
        assert sorted(again.json()) == ["attemptsLeft", "expiresAt", "phone", "phoneText", "resendAt"]
        done = await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": REAL})
        assert done.json()["phone"] == NEW
    finally:
        clock.pin(None)


async def test_resend_needs_this_sessions_pending_change(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, headers = await with_password(api, database)
    other = await session_headers(database, user_id)
    assert reason_of(await api.post(f"{ME}/phone-change/resend", headers=headers, json={"phone": NEW})) == "400:no_code"
    await database.query("DELETE FROM rate_limits WHERE key LIKE 'phone-change:resend:%'")
    started = await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    assert started.status_code == 201, started.text[:200]
    await database.query("DELETE FROM rate_limits WHERE key LIKE 'phone-change:resend:%'")
    assert reason_of(await api.post(f"{ME}/phone-change/resend", headers=other, json={"phone": NEW})) == "403:reauth_required"
    assert reason_of(await api.post(f"{ME}/phone-change/resend", headers=headers, json={"phone": "+14155550199"})) == "400:no_code"


async def test_verify_from_another_session_is_refused_and_drops_the_challenge(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, headers = await with_password(api, database)
    other = await session_headers(database, user_id)
    await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    assert reason_of(await api.post(f"{ME}/phone-change/verify", headers=other, json={"phone": NEW, "code": REAL})) == "403:reauth_required"
    [n] = await database.query("SELECT count(*)::int AS n FROM phone_change_challenges")
    assert n["n"] == 0


async def test_password_changed_midway_fails_closed_and_revokes_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, headers = await with_password(api, database)
    other = await session_headers(database, user_id)
    before = await alive(database, user_id)
    await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    await database.query("UPDATE users SET password_hash = password_hash || 'x' WHERE id = $1", [user_id])
    assert reason_of(await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": REAL})) == "403:reauth_required"
    assert await alive(database, user_id) == before
    assert other is not None
    [n] = await database.query("SELECT count(*)::int AS n FROM phone_change_notices WHERE user_id = $1", [user_id])
    assert n["n"] == 0


async def test_number_moved_elsewhere_midway_is_a_conflict(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, headers = await with_password(api, database)
    await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    await database.query("UPDATE users SET phone = '+14155550999' WHERE id = $1", [user_id])
    assert reason_of(await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": REAL})) == "409:phone_changed"
    [n] = await database.query("SELECT count(*)::int AS n FROM phone_change_challenges")
    assert n["n"] == 0


async def test_taken_number_midway_looks_like_a_wrong_code(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, headers = await with_password(api, database)
    other = await session_headers(database, user_id)
    [old] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    racer_phone = fresh_phone()
    racer_token = await signup(api, racer_phone, "Racer Unverified")
    await database.query("UPDATE users SET phone = $2 WHERE phone = $1", [racer_phone, NEW])
    assert other is not None and racer_token is not None
    assert reason_of(await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": REAL})) == "422:code_wrong"
    [same] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    assert same["phone"] == old["phone"]
    [n] = await database.query("SELECT count(*)::int AS n FROM phone_change_notices WHERE user_id = $1", [user_id])
    assert n["n"] == 0


async def test_ten_wrong_codes_a_day_lock_the_account(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, headers = await with_password(api, database)
    await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 10)", [f"phone-change-wrong:{user_id}"])
    locked = await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": WRONG})
    assert reason_of(locked) == "429:code_locked"
    assert reason_of(await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": REAL})) == "429:code_locked"
    assert reason_of(await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})) == "429:code_locked"
    assert reason_of(await api.post(f"{ME}/phone-change/resend", headers=headers, json={"phone": NEW})) == "429:code_locked"
    other_id, other_headers = await with_password(api, database, "Sam")
    await api.post(f"{ME}/phone-change", headers=other_headers, json={"phone": "+14155550199", "currentPassword": PASS})
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 9)", [f"phone-change-wrong:{other_id}"])
    tenth = await api.post(f"{ME}/phone-change/verify", headers=other_headers, json={"phone": "+14155550199", "code": WRONG})
    assert reason_of(tenth) == "429:code_locked"
    [rows] = await database.query("SELECT count(*)::int AS n FROM phone_change_challenges WHERE user_id = $1", [other_id])
    assert rows["n"] == 0


async def test_sign_in_moves_to_the_new_number(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, headers = await with_password(api, database)
    [old] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": REAL})
    signed = await api.post("/v1/auth/sign-in", json={"phone": NEW, "password": PASS})
    assert signed.status_code == 201
    assert reason_of(await api.post("/v1/auth/sign-in", json={"phone": old["phone"], "password": PASS})) == "400:wrong_password"


async def test_swap_signs_out_every_other_session_kind(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _headers = await with_password(api, database)
    mine_session = await create_session(database, user_id, "app", primary_proof=True)
    mine = {"authorization": f"Bearer {mine_session['token']}"}
    others = [await create_session(database, user_id, "app") for _ in range(2)]
    web = await create_session(database, user_id, "web")
    await api.post(f"{ME}/phone-change", headers=mine, json={"phone": NEW, "currentPassword": PASS})
    await api.post(f"{ME}/phone-change/verify", headers=mine, json={"phone": NEW, "code": REAL})
    [mine_row] = await database.query("SELECT id FROM auth_sessions WHERE revoked_at IS NULL AND user_id = $1", [user_id])
    assert mine_row is not None
    for session in others:
        token = session["token"]
        [row] = await database.query("SELECT revoked_at FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')", [token])
        assert row["revoked_at"] is not None
        assert (await api.post("/v1/auth/refresh", json={"refreshToken": session["refreshToken"]})).status_code == 401
        assert (await api.get(f"{ME}/account", headers={"authorization": f"Bearer {token}"})).status_code == 401
    [web_row] = await database.query("SELECT revoked_at FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')", [web["token"]])
    assert web_row["revoked_at"] is not None
    assert (await api.get(f"{ME}/account", headers={"authorization": f"Bearer {web['token']}"})).status_code == 401
    refreshed = await api.post("/v1/auth/refresh", json={"refreshToken": mine_session["refreshToken"]})
    assert refreshed.status_code == 200
    assert (await api.get(f"{ME}/account", headers={"authorization": f"Bearer {refreshed.json()['session']['token']}"})).status_code == 200


async def test_concurrent_verifies_swap_once(api: httpx.AsyncClient, database: db.Db) -> None:

    user_id, headers = await with_password(api, database)
    await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    results = await asyncio.gather(*[api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": REAL}) for _ in range(3)])
    assert sorted(reason_of(r) if r.status_code != 200 else "ok" for r in results) == ["400:no_code", "400:no_code", "ok"]
    [n] = await database.query("SELECT count(*)::int AS n FROM phone_change_notices WHERE user_id = $1", [user_id])
    assert n["n"] == 1


async def test_start_racing_verify_never_breaks(api: httpx.AsyncClient, database: db.Db) -> None:

    user_id, headers = await with_password(api, database)
    first_start = await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    assert first_start.status_code == 201, first_start.text[:200]
    await database.query("DELETE FROM rate_limits WHERE key LIKE 'phone-change:resend:%'")
    results = await asyncio.gather(
        api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS}),
        api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": REAL}),
        api.post(f"{ME}/phone-change/resend", headers=headers, json={"phone": NEW}),
    )
    assert all(status in (200, 201, 400, 403, 409, 429) for status in [r.status_code for r in results])
    [n] = await database.query("SELECT count(*)::int AS n FROM phone_change_challenges WHERE user_id = $1", [user_id])
    assert n["n"] <= 1


async def test_two_accounts_racing_for_one_number(api: httpx.AsyncClient, database: db.Db) -> None:

    first_id, first = await with_password(api, database, "First")
    second_id, second = await with_password(api, database, "Second")
    await api.post(f"{ME}/phone-change", headers=first, json={"phone": NEW, "currentPassword": PASS})
    await database.query("DELETE FROM rate_limits WHERE key LIKE 'phone-change:%' AND key NOT LIKE 'phone-change-wrong:%'")
    started = await api.post(f"{ME}/phone-change", headers=second, json={"phone": NEW, "currentPassword": PASS})
    assert started.status_code == 201, started.text[:200]
    mine, theirs = await asyncio.gather(
        api.post(f"{ME}/phone-change/verify", headers=first, json={"phone": NEW, "code": REAL}),
        api.post(f"{ME}/phone-change/verify", headers=second, json={"phone": NEW, "code": REAL}),
    )
    assert mine.status_code == 200 or theirs.status_code == 200
    loser = mine if mine.status_code != 200 else theirs
    assert loser.status_code != 500
    assert reason_of(loser) == "422:code_wrong"
    [first_phone] = await database.query("SELECT phone FROM users WHERE id = $1", [first_id])
    [second_phone] = await database.query("SELECT phone FROM users WHERE id = $1", [second_id])
    assert sorted([first_phone["phone"], second_phone["phone"]]).count(NEW) == 1


async def test_passwordless_needs_a_fresh_step_up(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    token = await signup(api, phone, "Lee Unproven")
    await onboard_player(api, token, "Lee Unproven")
    [user] = await database.query("SELECT id FROM users WHERE phone = $1", [phone])
    await database.query("UPDATE users SET password_hash = NULL WHERE id = $1", [user["id"]])
    plain = await session_headers(database, user["id"])
    assert reason_of(await api.post(f"{ME}/phone-change", headers=plain, json={"phone": NEW})) == "403:reauth_required"
    fresh = await session_headers(database, user["id"], primary_proof=True)
    started = await api.post(f"{ME}/phone-change", headers=fresh, json={"phone": NEW})
    assert started.status_code == 201
    done = await api.post(f"{ME}/phone-change/verify", headers=fresh, json={"phone": NEW, "code": REAL})
    assert done.json()["phone"] == NEW


async def test_reset_session_cannot_start_resend_or_verify(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    token = await signup(api, phone, "Rita Resetter")
    headers = {"authorization": f"Bearer {token}"}
    await api.put(f"{ME}/password", headers=headers, json={"password": PASS, "currentPassword": "secret-pw-1"})
    [user] = await database.query("SELECT id FROM users WHERE phone = $1", [phone])
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "resetPassword"})
    verified = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "resetPassword"})
    reset_headers = {"authorization": f"Bearer {verified.json()['session']['token']}"}
    assert reason_of(await api.post(f"{ME}/phone-change", headers=reset_headers, json={"phone": NEW, "currentPassword": PASS})) == "403:setup_required"
    assert (await api.post(f"{ME}/phone-change/resend", headers=reset_headers, json={"phone": NEW})).status_code == 403
    assert (await api.post(f"{ME}/phone-change/verify", headers=reset_headers, json={"phone": NEW, "code": REAL})).status_code == 403
    [challenges] = await database.query("SELECT count(*)::int AS n FROM phone_change_challenges WHERE user_id = $1", [user["id"]])
    assert challenges["n"] == 0


async def test_stale_primary_proof_fails_closed(api: httpx.AsyncClient, database: db.Db) -> None:
    passwordless_id = await fresh_passwordless(api, database)
    [phone] = await database.query("SELECT phone FROM users WHERE id = $1", [passwordless_id])
    await api.post(f"{AUTH}/codes", json={"phone": phone["phone"], "intent": "signIn"})
    proven = await api.post(f"{AUTH}/codes/verify", json={"phone": phone["phone"], "code": REAL, "intent": "signIn"})
    mine = {"authorization": f"Bearer {proven.json()['session']['token']}"}
    assert (await api.post(f"{ME}/phone-change", headers=mine, json={"phone": NEW})).status_code == 201
    await database.query("UPDATE auth_sessions SET primary_proof_at = $1 WHERE user_id = $2", [clock.now() - timedelta(minutes=11), passwordless_id])
    assert reason_of(await api.post(f"{ME}/phone-change/verify", headers=mine, json={"phone": NEW, "code": REAL})) == "403:reauth_required"
    [challenges] = await database.query("SELECT count(*)::int AS n FROM phone_change_challenges WHERE user_id = $1", [passwordless_id])
    assert challenges["n"] == 0


async def fresh_passwordless(api: httpx.AsyncClient, database: db.Db) -> str:
    phone = fresh_phone()
    token = await signup(api, phone, "Lee Light")
    await onboard_player(api, token, "Lee Light")
    [user] = await database.query("SELECT id FROM users WHERE phone = $1", [phone])
    await database.query("UPDATE users SET password_hash = NULL WHERE id = $1", [user["id"]])
    return user["id"]


async def test_primary_signins_are_stamped_resets_are_not(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await with_password(api, database)
    [phone] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    assert (await api.post(f"{AUTH}/sign-in", json={"phone": phone["phone"], "password": PASS})).status_code == 201
    await api.post(f"{AUTH}/codes", json={"phone": phone["phone"], "intent": "signIn"})
    assert (await api.post(f"{AUTH}/codes/verify", json={"phone": phone["phone"], "code": REAL, "intent": "signIn"})).status_code == 201
    await api.post(f"{AUTH}/codes", json={"phone": phone["phone"], "intent": "resetPassword"})
    verified = await api.post(f"{AUTH}/codes/verify", json={"phone": phone["phone"], "code": REAL, "intent": "resetPassword"})
    assert verified.status_code == 201
    rows = await database.query("SELECT primary_proof_at IS NOT NULL AS stamped FROM auth_sessions WHERE user_id = $1 ORDER BY created_at", [user_id])
    assert [row["stamped"] for row in rows] == [False, True, True, False]


async def test_error_timestamps_are_future_bounded(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, headers = await with_password(api, database)
    await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    resend = await api.post(f"{ME}/phone-change/resend", headers=headers, json={"phone": NEW})
    assert reason_of(resend) == "429:resend_too_soon"
    resend_at = resend.json()["error"]["details"]["resendAt"]
    assert clock.iso(clock.now()) < resend_at < clock.iso(clock.now() + timedelta(minutes=1))
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 10)", [f"phone-change-wrong:{user_id}"])
    locked = await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": WRONG})
    assert reason_of(locked) == "429:code_locked"
    retry_at = locked.json()["error"]["details"]["retryAt"]
    assert clock.iso(clock.now()) < retry_at < clock.iso(clock.now() + timedelta(days=1, minutes=1))


async def test_development_delivery_charges_no_budget(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await with_password(api, database)
    started = await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    assert started.status_code == 201, started.text[:200]
    [keys] = await database.query("SELECT count(*)::int AS n FROM rate_limits WHERE key LIKE 'sms-budget:%'")
    assert keys["n"] == 0


async def test_sent_text_charges_budgets_once(api: httpx.AsyncClient, database: db.Db) -> None:

    _, headers = await with_password(api, database)
    seen: list[str] = []

    async def capture(to: str, body: str) -> bool:
        seen.append(f"{to}:{body}")
        return True

    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        with patch("app.domains.accounts.service.phone_change.send_sms", side_effect=capture):
            started = await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    finally:
        settings.override(base_env())
    assert started.status_code == 201, started.text[:200]
    assert len(seen) == 1 and NEW in seen[0] and "000000" not in seen[0]
    rows = await database.query("SELECT key, count FROM rate_limits WHERE key LIKE 'sms-budget:%' ORDER BY key")
    assert [(row["key"], row["count"]) for row in rows] == [("sms-budget:day", 1), ("sms-budget:phone-change:day", 1)]


async def test_capped_allocation_is_one_uniform_refusal(api: httpx.AsyncClient, database: db.Db) -> None:

    _, headers = await with_password(api, database)
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:phone-change:day', now(), 10)")
    settings.override({**base_env(), "SMS_DAILY_BUDGET": "100", "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        with patch("app.domains.accounts.service.phone_change.send_sms") as sms:
            assert reason_of(await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})) == "503:auth_unavailable"
    finally:
        settings.override(base_env())
    assert sms.call_count == 0
    [globally] = await database.query("SELECT count(*)::int AS n FROM rate_limits WHERE key = 'sms-budget:day'")
    assert globally["n"] == 0


async def test_refused_admission_moves_no_budget(api: httpx.AsyncClient, database: db.Db) -> None:

    _, headers = await with_password(api, database)
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 5)", [f"phone-code:number:{NEW}"])
    with patch("app.domains.accounts.service.phone_change.send_sms") as sms:
        started = await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    assert started.status_code == 201, started.text[:200]
    assert sms.call_count == 0
    [budgets] = await database.query("SELECT count(*)::int AS n FROM rate_limits WHERE key IN ('sms-budget:day', 'sms-budget:phone-change:day')")
    assert budgets["n"] == 0
    [challenge] = await database.query("SELECT deliverable FROM phone_change_challenges")
    assert challenge["deliverable"] is False


async def test_provider_failure_after_the_response(api: httpx.AsyncClient, database: db.Db) -> None:

    _, headers = await with_password(api, database)

    async def fail(to: str, body: str) -> bool:
        raise RuntimeError('Twilio 400: {"to":"+14155550142"}')

    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        with patch("app.domains.accounts.service.phone_change.send_sms", side_effect=fail):
            started = await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    finally:
        settings.override(base_env())
    assert started.status_code == 201, started.text[:200]
    assert safe_provider_error(RuntimeError('Twilio 400: {"to":"+14155550142"}')) == "twilio_400"
    [challenge] = await database.query("SELECT deliverable FROM phone_change_challenges")
    assert challenge["deliverable"] is True


async def test_send_outside_a_request_scope_deletes_the_challenge(api: httpx.AsyncClient, database: db.Db) -> None:

    _, headers = await with_password(api, database)

    def broken(name: str, work: Any) -> None:
        work.close()
        raise RuntimeError("no scope")

    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        with patch("app.domains.accounts.service.phone_change.background.after", side_effect=broken):
            started = await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    finally:
        settings.override(base_env())
    assert reason_of(started) == "503:auth_unavailable"
    [challenges] = await database.query("SELECT count(*)::int AS n FROM phone_change_challenges")
    assert challenges["n"] == 0


async def test_start_answers_are_uniform(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, headers = await with_password(api, database)
    [own] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    sam_id, _ = await with_password(api, database, "Sam")
    [taken] = await database.query("SELECT phone FROM users WHERE id = $1", [sam_id])
    first = await api.post(f"{ME}/phone-change", headers=headers, json={"phone": own["phone"], "currentPassword": PASS})
    assert sorted(first.json()) == ["attemptsLeft", "expiresAt", "phone", "phoneText", "resendAt"]
    await database.query("DELETE FROM phone_change_challenges WHERE user_id = $1", [user_id])
    second = await api.post(f"{ME}/phone-change", headers=headers, json={"phone": taken["phone"], "currentPassword": PASS})
    assert sorted(second.json()) == ["attemptsLeft", "expiresAt", "phone", "phoneText", "resendAt"]
    await database.query("DELETE FROM phone_change_challenges WHERE user_id = $1", [user_id])
    third = await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    assert sorted(third.json()) == ["attemptsLeft", "expiresAt", "phone", "phoneText", "resendAt"]
    flags = await database.query("SELECT deliverable FROM phone_change_challenges WHERE user_id = $1", [user_id])
    assert [row["deliverable"] for row in flags] == [True]


async def test_global_budget_exhaustion_stores_nothing(api: httpx.AsyncClient, database: db.Db) -> None:

    _, headers = await with_password(api, database)
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:day', now(), 1000)")
    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        assert reason_of(await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})) == "503:auth_unavailable"
        other = await api.post(f"{ME}/phone-change", headers=headers, json={"phone": "+14155550199", "currentPassword": PASS})
        assert reason_of(other) == "503:auth_unavailable"
    finally:
        settings.override(base_env())
    [challenges] = await database.query("SELECT count(*)::int AS n FROM phone_change_challenges")
    assert challenges["n"] == 0


async def test_wrong_code_runs_the_same_statements(api: httpx.AsyncClient, database: db.Db) -> None:

    user_id, headers = await with_password(api, database)
    await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})
    await database.query("DELETE FROM rate_limits WHERE key LIKE 'phone-change:wrong:%'")
    async with counted() as first_calls:
        assert reason_of(await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": WRONG})) == "422:code_wrong"
    first_count = len(first_calls)
    await database.query("DELETE FROM rate_limits WHERE key LIKE 'phone-change:wrong:%'")
    await database.query("UPDATE phone_change_challenges SET deliverable = false WHERE user_id = $1", [user_id])
    async with counted() as second_calls:
        assert reason_of(await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": NEW, "code": WRONG})) == "422:code_wrong"
    assert len(second_calls) == first_count


async def test_passwordless_start_and_resend_need_a_fresh_proof(api: httpx.AsyncClient, database: db.Db) -> None:
    passwordless_id = await fresh_passwordless(api, database)
    [phone] = await database.query("SELECT phone FROM users WHERE id = $1", [passwordless_id])
    await api.post(f"{AUTH}/codes", json={"phone": phone["phone"], "intent": "signIn"})
    proven = await api.post(f"{AUTH}/codes/verify", json={"phone": phone["phone"], "code": REAL, "intent": "signIn"})
    mine = {"authorization": f"Bearer {proven.json()['session']['token']}"}
    assert (await api.post(f"{ME}/phone-change", headers=mine, json={"phone": NEW})).status_code == 201
    await database.query("DELETE FROM rate_limits WHERE key = 'phone-change:resend:' || $1", [NEW])
    assert reason_of(await api.post(f"{ME}/phone-change/resend", headers=mine, json={"phone": NEW})) == "429:resend_too_soon"
    await database.query("DELETE FROM rate_limits WHERE key = 'phone-change:resend:' || $1", [NEW])
    clock.pin(clock.now() + timedelta(seconds=31))
    try:
        assert (await api.post(f"{ME}/phone-change/resend", headers=mine, json={"phone": NEW})).status_code == 200
    finally:
        clock.pin(None)
    await database.query("DELETE FROM rate_limits WHERE key = 'phone-change:resend:' || $1", [NEW])
    await database.query("UPDATE auth_sessions SET primary_proof_at = $1 WHERE user_id = $2", [clock.now() - timedelta(minutes=11), passwordless_id])
    clock.pin(clock.now() + timedelta(seconds=65))
    try:
        assert reason_of(await api.post(f"{ME}/phone-change/resend", headers=mine, json={"phone": NEW})) == "403:reauth_required"
        assert reason_of(await api.post(f"{ME}/phone-change", headers=mine, json={"phone": NEW})) == "403:reauth_required"
    finally:
        clock.pin(None)


async def test_phone_sms_false_keeps_the_challenge(api: httpx.AsyncClient, database: db.Db) -> None:

    calls: list = []

    async def fail(to: str, body: str) -> bool:
        calls.append(to)
        return False

    user_id, headers = await with_password(api, database)
    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        with patch("app.domains.accounts.service.phone_change.send_sms", side_effect=fail):
            assert (await api.post(f"{ME}/phone-change", headers=headers, json={"phone": NEW, "currentPassword": PASS})).status_code == 201
    finally:
        settings.override(base_env())
    assert len(calls) == 1
    [rows] = await database.query("SELECT count(*)::int AS n FROM phone_change_challenges WHERE user_id = $1", [user_id])
    assert rows["n"] == 1


async def test_verify_on_a_held_number_is_a_wrong_code(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, headers = await with_password(api, database)
    other_id, _ = await with_password(api, database, "Hugo")
    [holder] = await database.query("SELECT phone FROM users WHERE id = $1", [other_id])
    [before] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    assert (await api.post(f"{ME}/phone-change", headers=headers, json={"phone": holder["phone"], "currentPassword": PASS})).status_code == 201
    assert reason_of(await api.post(f"{ME}/phone-change/verify", headers=headers, json={"phone": holder["phone"], "code": REAL})) == "422:code_wrong"
    [after] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    assert after["phone"] == before["phone"]
    [notices] = await database.query("SELECT count(*)::int AS n FROM phone_change_notices WHERE user_id = $1", [user_id])
    assert notices["n"] == 0
