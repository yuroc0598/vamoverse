import asyncio
from datetime import timedelta
from unittest.mock import patch

import httpx

from app.core import background, clock, db, settings
from app.domains.accounts.service.sessions import create_session
from tests.stories.conftest import base_env, fresh_phone, onboard_player, signup

ME = "/v1/me"
AUTH = "/v1/auth"
REAL = "000000"
WRONG = "111111"
PASS = "a-long-pass-phrase-9"
NEXT = "another-long-pass-phrase-7"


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


async def prove(api: httpx.AsyncClient, database: db.Db, name: str = "Pat") -> tuple[str, dict[str, str], str]:
    user_id, _headers = await with_password(api, database, name)
    mine = await session_headers(database, user_id)
    got = await api.post(f"{ME}/password/proof", headers=mine, json={"currentPassword": PASS})
    assert got.status_code == 201, got.text[:200]
    return user_id, mine, got.json()["proof"]


async def password_works(api: httpx.AsyncClient, phone: str, password: str) -> bool:
    answer = await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": password})
    return answer.status_code == 201


async def test_proof_then_change_keeps_this_session_signs_out_the_rest(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, headers = await with_password(api, database)
    mine = await session_headers(database, user_id)
    other = await session_headers(database, user_id)
    [phone] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    got = await api.post(f"{ME}/password/proof", headers=mine, json={"currentPassword": PASS})
    assert got.json()["proof"].startswith("pwp_")
    done = await api.post(f"{ME}/password/change", headers=mine, json={"proof": got.json()["proof"], "password": NEXT})
    assert done.json() == {"changed": True, "signedOutOtherDevices": 2}
    assert await password_works(api, phone["phone"], NEXT) is True
    assert await password_works(api, phone["phone"], PASS) is False
    assert (await api.get(f"{ME}/account", headers=mine)).status_code == 200
    assert (await api.get(f"{ME}/account", headers=other)).status_code == 401
    assert (await api.get(f"{ME}/account", headers=headers)).status_code == 401


async def test_wrong_password_counts_down_and_empty_is_told_apart(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await with_password(api, database)
    headers = await session_headers(database, user_id)
    bad = await api.post(f"{ME}/password/proof", headers=headers, json={"currentPassword": "wrong-wrong-1"})
    assert bad.status_code == 422
    assert bad.json()["error"]["details"]["reason"] == "wrong_password"
    assert bad.json()["error"]["details"]["attemptsLeft"] == 9
    [n] = await database.query("SELECT count(*)::int AS n FROM password_change_proofs WHERE user_id = $1", [user_id])
    assert n["n"] == 0
    assert reason_of(await api.post(f"{ME}/password/proof", headers=headers, json={"currentPassword": ""})) == "422:current_password_required"
    assert (await api.post(f"{ME}/password/proof", headers=headers, json={"currentPassword": PASS})).status_code == 201


async def test_passwordless_account_gets_no_password_proof(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    token = await signup(api, phone, "Lee Unproven")
    await onboard_player(api, token, "Lee Unproven")
    [user] = await database.query("SELECT id FROM users WHERE phone = $1", [phone])
    await database.query("UPDATE users SET password_hash = NULL WHERE id = $1", [user["id"]])
    headers = await session_headers(database, user["id"])
    assert reason_of(await api.post(f"{ME}/password/proof", headers=headers, json={"currentPassword": PASS})) == "422:no_password"
    sent = await api.post(f"{ME}/password/codes", headers=headers)
    assert sent.json()["attemptsLeft"] == 5
    proven = await api.post(f"{ME}/password/codes/verify", headers=headers, json={"code": REAL})
    assert proven.json()["proof"].startswith("pwp_")
    changed = await api.post(f"{ME}/password/change", headers=headers, json={"proof": proven.json()["proof"], "password": NEXT})
    assert changed.json() == {"changed": True, "signedOutOtherDevices": 1}
    assert await password_works(api, phone, NEXT) is True


async def test_without_sign_in_every_command_is_closed(api: httpx.AsyncClient, database: db.Db) -> None:
    assert (await api.post(f"{ME}/password/proof", json={"currentPassword": PASS})).status_code == 401
    assert (await api.post(f"{ME}/password/codes", json={})).status_code == 401
    assert (await api.post(f"{ME}/password/codes/verify", json={"code": REAL})).status_code == 401
    assert (await api.post(f"{ME}/password/change", json={"proof": "pwp_" + "a" * 43, "password": NEXT})).status_code == 401


async def test_code_path_wrong_codes_count_down_and_expire(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _headers = await with_password(api, database)
    mine = await session_headers(database, user_id)
    assert reason_of(await api.post(f"{ME}/password/codes/verify", headers=mine, json={"code": WRONG})) == "400:no_code"
    await api.post(f"{ME}/password/codes", headers=mine)
    for left in (4, 3, 2, 1):
        bad = await api.post(f"{ME}/password/codes/verify", headers=mine, json={"code": WRONG})
        assert reason_of(bad) == "422:code_wrong"
        assert bad.json()["error"]["details"]["attemptsLeft"] == left
    assert reason_of(await api.post(f"{ME}/password/codes/verify", headers=mine, json={"code": WRONG})) == "422:too_many_attempts"
    assert reason_of(await api.post(f"{ME}/password/codes/verify", headers=mine, json={"code": REAL})) == "400:too_many_attempts"
    await database.query("DELETE FROM rate_limits WHERE key LIKE 'password-step-up:resend:%'")
    clock.pin(clock.now() + timedelta(seconds=31))
    try:
        await api.post(f"{ME}/password/codes", headers=mine)
        clock.pin(clock.now() + timedelta(minutes=11))
        assert reason_of(await api.post(f"{ME}/password/codes/verify", headers=mine, json={"code": REAL})) == "400:code_expired"
    finally:
        clock.pin(None)


async def test_proof_works_once_then_identical_retry_is_free(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, mine, proof = await prove(api, database)
    [phone] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    first = await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": NEXT})
    assert first.json() == {"changed": True, "signedOutOtherDevices": 1}
    second = await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": NEXT})
    assert second.json() == {"changed": True, "signedOutOtherDevices": 1}
    assert reason_of(await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": "a-third-long-phrase-3"})) == "403:proof_invalid"
    assert await password_works(api, phone["phone"], NEXT) is True


async def test_proof_is_bound_to_this_session_only(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, mine, proof = await prove(api, database)
    elsewhere = await session_headers(database, user_id)
    assert reason_of(await api.post(f"{ME}/password/change", headers=elsewhere, json={"proof": proof, "password": NEXT})) == "403:proof_invalid"
    assert reason_of(await api.post(f"{ME}/password/change", headers=mine, json={"proof": "pwp_short", "password": NEXT})) == "403:proof_invalid"
    assert reason_of(await api.post(f"{ME}/password/change", headers=mine, json={"proof": "pwp_" + "x" * 43, "password": NEXT})) == "403:proof_invalid"
    [phone] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    assert await password_works(api, phone["phone"], PASS) is True
    assert (await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": NEXT})).json()["changed"] is True
    assert await password_works(api, phone["phone"], NEXT) is True


async def test_expired_proof_and_replacement(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, mine, proof = await prove(api, database)
    clock.pin(clock.now() + timedelta(minutes=11))
    try:
        assert reason_of(await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": NEXT})) == "403:proof_expired"
    finally:
        clock.pin(None)
    second = await api.post(f"{ME}/password/proof", headers=mine, json={"currentPassword": PASS})
    third = await api.post(f"{ME}/password/proof", headers=mine, json={"currentPassword": PASS})
    assert reason_of(await api.post(f"{ME}/password/change", headers=mine, json={"proof": second.json()["proof"], "password": NEXT})) == "403:proof_invalid"
    [n] = await database.query("SELECT count(*)::int AS n FROM password_change_proofs WHERE user_id = $1", [user_id])
    assert n["n"] == 1
    assert (await api.post(f"{ME}/password/change", headers=mine, json={"proof": third.json()["proof"], "password": NEXT})).json()["changed"] is True


async def test_weak_password_keeps_the_proof_but_ten_end_it(api: httpx.AsyncClient, database: db.Db) -> None:
    _user_id, mine, proof = await prove(api, database)
    assert reason_of(await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": "short"})) == "422:weak_password"
    assert reason_of(await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": "password123"})) == "422:common_password"
    assert (await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": NEXT})).json()["changed"] is True
    sam_id, sam_headers, sam_proof = await prove(api, database, "Sam")
    assert sam_id is not None
    for _ in range(10):
        answer = await api.post(f"{ME}/password/change", headers=sam_headers, json={"proof": sam_proof, "password": "short"})
        assert reason_of(answer) == "422:weak_password"
    [gone] = await database.query("SELECT count(*)::int AS n FROM password_change_proofs WHERE user_id = $1", [sam_id])
    assert gone["n"] == 0


async def test_proof_dies_when_password_changes_elsewhere(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, mine, proof = await prove(api, database)
    await database.query("UPDATE users SET password_hash = password_hash || 'x' WHERE id = $1", [user_id])
    assert reason_of(await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": NEXT})) == "403:proof_invalid"
    [gone] = await database.query("SELECT count(*)::int AS n FROM password_change_proofs WHERE user_id = $1", [user_id])
    assert gone["n"] == 0


async def test_revoked_session_cannot_use_its_proof(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, mine, proof = await prove(api, database)
    await database.query("UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1", [user_id])
    assert (await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": NEXT})).status_code == 401


async def test_change_kills_reset_codes_and_phone_challenges(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, mine, proof = await prove(api, database)
    [phone] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    purposes = await _purposes(database, phone["phone"])
    assert purposes == []
    await api.post(f"{AUTH}/codes", json={"phone": phone["phone"], "intent": "resetPassword"})
    purposes = await _purposes(database, phone["phone"])
    assert purposes == ["resetPassword"]
    await api.post(f"{ME}/phone-change", headers=mine, json={"phone": "+14155550142", "currentPassword": PASS})
    await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": NEXT})
    purposes = await _purposes(database, phone["phone"])
    assert purposes == []
    assert reason_of(await api.post(f"{ME}/phone-change/verify", headers=mine, json={"phone": "+14155550142", "code": REAL})) == "403:reauth_required"
    [same] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    assert same["phone"] == phone["phone"]
    await api.post(f"{AUTH}/codes", json={"phone": phone["phone"], "intent": "signIn"})
    second = await api.post(f"{ME}/password/proof", headers=mine, json={"currentPassword": NEXT})
    assert second.status_code == 201, second.text[:200]
    changed = await api.post(f"{ME}/password/change", headers=mine, json={"proof": second.json()["proof"], "password": PASS})
    assert changed.json()["changed"] is True
    purposes = await _purposes(database, phone["phone"])
    assert purposes == ["signIn"]


async def _purposes(database: db.Db, phone: str) -> list[str]:
    rows = await database.query("SELECT purpose FROM auth_codes WHERE phone = $1", [phone])
    return [row["purpose"] for row in rows]


async def test_concurrent_changes_one_proof_one_winner(api: httpx.AsyncClient, database: db.Db) -> None:

    user_id, mine, proof = await prove(api, database)
    [phone] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    first, second = await asyncio.gather(
        api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": "winner-one-password-1"}),
        api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": "winner-two-password-2"}),
    )
    assert sorted([first.status_code, second.status_code]) == [200, 403]
    won = first if first.status_code == 200 else second
    assert won.json()["changed"] is True
    [now] = await database.query("SELECT count(*)::int AS n FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL", [user_id])
    assert now["n"] == 1
    winner = "winner-one-password-1" if first.status_code == 200 else "winner-two-password-2"
    loser = "winner-two-password-2" if first.status_code == 200 else "winner-one-password-1"
    assert await password_works(api, phone["phone"], winner) is True
    assert await password_works(api, phone["phone"], loser) is False


async def test_concurrent_identical_changes_agree(api: httpx.AsyncClient, database: db.Db) -> None:

    user_id, mine, proof = await prove(api, database)
    [phone] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    first, second = await asyncio.gather(
        api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": NEXT}),
        api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": NEXT}),
    )
    assert first.status_code == 200
    assert second.status_code in (200, 403)
    [now] = await database.query("SELECT count(*)::int AS n FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL", [user_id])
    assert now["n"] == 1
    assert await password_works(api, phone["phone"], NEXT) is True


async def test_concurrent_code_verifies_mint_one_proof(api: httpx.AsyncClient, database: db.Db) -> None:

    user_id, _ = await with_password(api, database)
    mine = await session_headers(database, user_id)
    await api.post(f"{ME}/password/codes", headers=mine)
    first, second = await asyncio.gather(
        api.post(f"{ME}/password/codes/verify", headers=mine, json={"code": REAL}),
        api.post(f"{ME}/password/codes/verify", headers=mine, json={"code": REAL}),
    )
    assert sorted([first.status_code, second.status_code]) == [200, 400]
    [n] = await database.query("SELECT count(*)::int AS n FROM password_change_proofs WHERE user_id = $1 AND state = 'proven'", [user_id])
    assert n["n"] == 1


async def test_reset_session_cannot_ask_for_or_use_a_proof(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    token = await signup(api, phone, "Rita Resetter")
    headers = {"authorization": f"Bearer {token}"}
    await api.put(f"{ME}/password", headers=headers, json={"password": PASS, "currentPassword": "secret-pw-1"})
    [user] = await database.query("SELECT id FROM users WHERE phone = $1", [phone])
    [before] = await database.query("SELECT password_hash FROM users WHERE id = $1", [user["id"]])
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "resetPassword"})
    verified = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "resetPassword"})
    reset_headers = {"authorization": f"Bearer {verified.json()['session']['token']}"}
    assert reason_of(await api.post(f"{ME}/password/proof", headers=reset_headers, json={"currentPassword": PASS})) == "403:setup_required"
    assert (await api.post(f"{ME}/password/codes", headers=reset_headers)).status_code == 403
    assert (await api.post(f"{ME}/password/codes/verify", headers=reset_headers, json={"code": REAL})).status_code == 403
    assert (await api.post(f"{ME}/password/change", headers=reset_headers, json={"proof": "pwp_" + "y" * 43, "password": NEXT})).status_code == 403
    [same] = await database.query("SELECT password_hash FROM users WHERE id = $1", [user["id"]])
    assert same["password_hash"] == before["password_hash"]


async def test_password_path_is_its_own_purpose(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await with_password(api, database)
    [phone] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    mine = await session_headers(database, user_id)
    await api.post(f"{ME}/password/codes", headers=mine)
    [codes] = await database.query("SELECT count(*)::int AS n FROM auth_codes WHERE phone = $1", [phone["phone"]])
    assert codes["n"] == 0
    assert reason_of(await api.post(f"{AUTH}/codes/verify", json={"phone": phone["phone"], "code": REAL, "intent": "signIn"})) == "400:no_code"
    assert reason_of(await api.post(f"{AUTH}/codes/verify", json={"phone": phone["phone"], "code": REAL, "intent": "resetPassword"})) == "400:no_code"
    await database.query("DELETE FROM password_change_proofs")
    await api.post(f"{AUTH}/codes", json={"phone": phone["phone"], "intent": "signIn"})
    assert reason_of(await api.post(f"{ME}/password/codes/verify", headers=mine, json={"code": REAL})) == "400:no_code"
    [kept] = await database.query("SELECT count(*)::int AS n FROM auth_codes WHERE phone = $1", [phone["phone"]])
    assert kept["n"] == 1


async def test_resend_carries_resend_at_then_replaces(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await with_password(api, database)
    mine = await session_headers(database, user_id)
    await api.post(f"{ME}/password/codes", headers=mine)
    again = await api.post(f"{ME}/password/codes", headers=mine)
    assert reason_of(again) == "429:resend_too_soon"
    assert again.json()["error"]["details"]["resendAt"] > clock.iso(clock.now())
    await database.query("DELETE FROM rate_limits WHERE key = 'password-step-up:resend:' || $1", [user_id])
    replaced = await api.post(f"{ME}/password/codes", headers=mine)
    assert replaced.status_code == 200, replaced.text[:200]
    assert replaced.json()["attemptsLeft"] == 5
    assert replaced.json()["resendAt"] > clock.iso(clock.now() + timedelta(seconds=29))
    assert (await api.post(f"{ME}/password/codes/verify", headers=mine, json={"code": REAL})).status_code == 200


async def test_legacy_set_password_still_needs_the_current_one(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, mine, proof = await prove(api, database)
    other = await session_headers(database, user_id)
    assert reason_of(await api.put(f"{ME}/password", headers=mine, json={"password": NEXT})) == "422:current_password_required"
    changed = await api.put(f"{ME}/password", headers=mine, json={"password": NEXT, "currentPassword": PASS})
    assert changed.status_code == 200
    assert (await api.get(f"{ME}/account", headers=mine)).status_code == 200
    assert (await api.get(f"{ME}/account", headers=other)).status_code == 401
    [phone] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    assert await password_works(api, phone["phone"], NEXT) is True
    await api.post(f"{AUTH}/codes", json={"phone": phone["phone"], "intent": "resetPassword"})
    changed_again = await api.put(f"{ME}/password", headers=mine, json={"password": PASS, "currentPassword": NEXT})
    assert changed_again.status_code == 200
    verified = await api.post(f"{AUTH}/codes/verify", json={"phone": phone["phone"], "code": REAL, "intent": "resetPassword"})
    assert verified.status_code == 201
    assert proof is not None


async def test_password_change_leaves_other_accounts_alone(api: httpx.AsyncClient, database: db.Db) -> None:
    _, mine, proof = await prove(api, database)
    sam_id, _, _ = await prove(api, database, "Sam")
    sam_session = await session_headers(database, sam_id)
    [sam_phone] = await database.query("SELECT phone FROM users WHERE id = $1", [sam_id])
    await api.post(f"{AUTH}/codes", json={"phone": sam_phone["phone"], "intent": "signIn"})
    registered = await api.post("/v1/devices", headers=sam_session, json={"token": "a1" * 32, "environment": "sandbox"})
    assert registered.status_code == 201, registered.text[:200]
    assert (await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": NEXT})).status_code == 200
    assert await alive_other(api, sam_session) is True
    assert (await api.post(f"{AUTH}/codes/verify", json={"phone": sam_phone["phone"], "code": REAL, "intent": "signIn"})).status_code == 201
    assert await password_works(api, sam_phone["phone"], PASS) is True
    [sam_devices] = await database.query("SELECT count(*)::int AS n FROM devices WHERE user_id = $1", [sam_id])
    assert sam_devices["n"] == 1


async def alive_other(api: httpx.AsyncClient, headers: dict[str, str]) -> bool:
    return (await api.get(f"{ME}/account", headers=headers)).status_code == 200


async def test_retry_refused_after_a_later_change(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, mine, proof = await prove(api, database)
    [phone] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    assert (await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": NEXT})).status_code == 200
    assert (await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": NEXT})).status_code == 200
    second = await api.post(f"{ME}/password/proof", headers=mine, json={"currentPassword": NEXT})
    assert second.status_code == 201, second.text[:200]
    assert (await api.post(f"{ME}/password/change", headers=mine, json={"proof": second.json()["proof"], "password": PASS})).status_code == 200
    assert reason_of(await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": PASS})) == "403:proof_invalid"
    assert await password_works(api, phone["phone"], PASS) is True


async def test_code_sign_in_for_existing_account_changes_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    token = await signup(api, phone, "Eve Existing")
    headers = {"authorization": f"Bearer {token}"}
    await api.put(f"{ME}/password", headers=headers, json={"password": PASS, "currentPassword": "secret-pw-1"})
    await onboard_player(api, token, "Eve Existing")
    [before] = await database.query("SELECT password_hash FROM users WHERE phone = $1", [phone])
    [users] = await database.query("SELECT count(*)::int AS n FROM users")
    other = await session_headers(database, (await database.query("SELECT id FROM users WHERE phone = $1", [phone]))[0]["id"])
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "signIn"})
    done = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "signIn"})
    assert done.status_code == 201
    assert done.json()["next"] == "done"
    [after] = await database.query("SELECT password_hash FROM users WHERE phone = $1", [phone])
    assert after["password_hash"] == before["password_hash"]
    [same] = await database.query("SELECT count(*)::int AS n FROM users")
    assert same["n"] == users["n"]
    assert other is not None


async def test_setup_gate_refuses_bookings(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    token = await signup(api, phone, "Nia Newcomer")
    headers = {"authorization": f"Bearer {token}"}
    assert reason_of(await api.get("/v1/players", headers=headers)) == "403:setup_required"


async def test_repeated_wrong_passwords_pause_proofs(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await with_password(api, database)
    mine = await session_headers(database, user_id)
    for _ in range(8):
        assert reason_of(await api.post(f"{ME}/password/proof", headers=mine, json={"currentPassword": "wrong-wrong-1"})) == "422:wrong_password"
    paused = await api.post(f"{ME}/password/proof", headers=mine, json={"currentPassword": "wrong-wrong-1"})
    assert reason_of(paused) == "429:rate_limited"
    assert paused.json()["error"]["details"]["retryAt"] > clock.iso(clock.now())


async def test_ten_wrong_codes_in_a_day_lock_the_code_path(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await with_password(api, database)
    mine = await session_headers(database, user_id)
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 10)", [f"password-step-up-wrong:{user_id}"])
    assert reason_of(await api.post(f"{ME}/password/codes", headers=mine)) == "429:code_locked"
    assert reason_of(await api.post(f"{ME}/password/codes/verify", headers=mine, json={"code": REAL})) == "429:code_locked"


async def test_stored_proofs_hashes_and_replies_carry_no_secrets(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, mine, proof = await prove(api, database)
    changed = await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": NEXT})
    assert changed.status_code == 200
    assert proof not in changed.text and NEXT not in changed.text and PASS not in changed.text
    [after] = await database.query("SELECT password_hash AS hash FROM users WHERE id = $1", [user_id])
    assert after["hash"] not in (NEXT, PASS)
    live = await session_headers(database, user_id)
    await api.post(f"{ME}/password/codes", headers=live)
    proven = await api.post(f"{ME}/password/codes/verify", headers=live, json={"code": REAL})
    sms_proof = proven.json()["proof"]
    [row] = await database.query("SELECT proof_hash AS proof, code_hash AS code FROM password_change_proofs WHERE user_id = $1", [user_id])
    assert row["proof"] != sms_proof and REAL not in (row["code"] or "")
    assert REAL not in proven.text


async def test_number_swap_kills_a_text_proof(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await with_password(api, database)
    mine = await session_headers(database, user_id)
    await api.post(f"{ME}/password/codes", headers=mine)
    proven = await api.post(f"{ME}/password/codes/verify", headers=mine, json={"code": REAL})
    sms_proof = proven.json()["proof"]
    other = await session_headers(database, user_id)
    swapped = await api.post(f"{ME}/phone-change", headers=other, json={"phone": "+14155550142", "currentPassword": PASS})
    assert swapped.status_code == 201, swapped.text[:200]
    verified = await api.post(f"{ME}/phone-change/verify", headers=other, json={"phone": "+14155550142", "code": REAL})
    assert verified.status_code == 200, verified.text[:200]
    assert reason_of(await api.post(f"{ME}/password/change", headers=other, json={"proof": sms_proof, "password": NEXT})) == "403:proof_invalid"
    assert await password_works(api, "+14155550142", PASS) is True


async def test_signin_and_reset_survive_a_change(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, mine, proof = await prove(api, database)
    [phone] = await database.query("SELECT phone FROM users WHERE id = $1", [user_id])
    assert (await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": NEXT})).status_code == 200
    assert await password_works(api, phone["phone"], NEXT) is True
    await api.post(f"{AUTH}/codes", json={"phone": phone["phone"], "intent": "resetPassword"})
    verified = await api.post(f"{AUTH}/codes/verify", json={"phone": phone["phone"], "code": REAL, "intent": "resetPassword"})
    reset_headers = {"authorization": f"Bearer {verified.json()['session']['token']}"}
    assert (await api.post(f"{AUTH}/password-reset", headers=reset_headers, json={"password": PASS})).status_code == 201
    assert await password_works(api, phone["phone"], PASS) is True


async def test_password_text_wording_and_spent_budget(api: httpx.AsyncClient, database: db.Db) -> None:

    user_id, _ = await with_password(api, database)
    mine = await session_headers(database, user_id)
    seen: list[str] = []

    async def capture(to: str, body: str) -> bool:
        seen.append(body)
        return True

    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        with patch("app.domains.accounts.service.password_step_up.send_sms", side_effect=capture):
            sent = await api.post(f"{ME}/password/codes", headers=mine)
    finally:
        settings.override(base_env())
    assert sent.status_code == 200, sent.text[:200]
    assert len(seen) == 1 and "change your password" in seen[0] and "10 minutes" in seen[0]
    [rows] = await database.query("SELECT count(*)::int AS n FROM rate_limits WHERE key = 'sms-budget:day'")
    assert rows["n"] == 1
    await database.query(
        "INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:day', now(), 1000) ON CONFLICT (key) DO UPDATE SET count = 1000"
    )
    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        with patch("app.domains.accounts.service.password_step_up.send_sms", side_effect=capture):
            await database.query("DELETE FROM rate_limits WHERE key LIKE 'password-step-up:resend:%'")
            refused = await api.post(f"{ME}/password/codes", headers=mine)
    finally:
        settings.override(base_env())
    assert reason_of(refused) == "503:auth_unavailable"


async def test_password_sms_failure_keeps_the_pending_code(api: httpx.AsyncClient, database: db.Db) -> None:

    calls: list = []

    async def fail(to: str, body: str) -> bool:
        calls.append(to)
        return False

    async def boom(to: str, body: str) -> bool:
        calls.append(to)
        raise RuntimeError("Twilio 500")

    user_id, _ = await with_password(api, database)
    mine = await session_headers(database, user_id)
    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        with patch("app.domains.accounts.service.password_step_up.send_sms", side_effect=fail):
            assert (await api.post(f"{ME}/password/codes", headers=mine)).status_code == 200
        await database.query("DELETE FROM rate_limits WHERE key = 'password-step-up:resend:' || $1", [user_id])
        with patch("app.domains.accounts.service.password_step_up.send_sms", side_effect=boom):
            assert (await api.post(f"{ME}/password/codes", headers=mine)).status_code == 200
    finally:
        settings.override(base_env())
    assert len(calls) == 2
    [row] = await database.query("SELECT state FROM password_change_proofs WHERE user_id = $1", [user_id])
    assert row["state"] == "pending"


async def test_password_dispatch_failure_is_unavailable(api: httpx.AsyncClient, database: db.Db) -> None:

    def down(name: str, work) -> None:
        if name == "password-step-up-sms":
            work.close()
            raise RuntimeError("queue down")
        return real_after(name, work)

    user_id, _ = await with_password(api, database)
    mine = await session_headers(database, user_id)
    real_after = background.after
    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        with patch.object(background, "after", side_effect=down):
            answer = await api.post(f"{ME}/password/codes", headers=mine)
    finally:
        settings.override(base_env())
    assert reason_of(answer) == "503:auth_unavailable"
    [rows] = await database.query("SELECT count(*)::int AS n FROM password_change_proofs WHERE user_id = $1", [user_id])
    assert rows["n"] == 0


async def test_code_bump_lock_drops_the_proof(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await with_password(api, database)
    mine = await session_headers(database, user_id)
    assert (await api.post(f"{ME}/password/codes", headers=mine)).status_code == 200
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 9)", [f"password-step-up-wrong:{user_id}"])
    tenth = await api.post(f"{ME}/password/codes/verify", headers=mine, json={"code": WRONG})
    assert reason_of(tenth) == "429:code_locked"
    [rows] = await database.query("SELECT count(*)::int AS n FROM password_change_proofs WHERE user_id = $1", [user_id])
    assert rows["n"] == 0


async def test_tampered_proof_cannot_change_the_password(api: httpx.AsyncClient, database: db.Db) -> None:
    _user_id, mine, proof = await prove(api, database)
    bad = proof[:-2] + "xx"
    assert reason_of(await api.post(f"{ME}/password/change", headers=mine, json={"proof": bad, "password": NEXT})) == "403:proof_invalid"
    _other_id, _other_headers, other_proof = await prove(api, database, "Ruth")
    assert reason_of(await api.post(f"{ME}/password/change", headers=mine, json={"proof": other_proof, "password": NEXT})) == "403:proof_invalid"


async def test_stale_used_proof_cannot_replay(api: httpx.AsyncClient, database: db.Db) -> None:
    _user_id, mine, proof = await prove(api, database)
    assert (await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": NEXT})).json()["changed"] is True
    clock.pin(clock.now() + timedelta(minutes=3))
    try:
        again = await api.post(f"{ME}/password/change", headers=mine, json={"proof": proof, "password": PASS})
    finally:
        clock.pin(None)
    assert reason_of(again) == "403:proof_invalid"


async def test_code_verify_binds_to_the_requesting_session(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await with_password(api, database)
    mine = await session_headers(database, user_id)
    other = await session_headers(database, user_id)
    assert (await api.post(f"{ME}/password/codes", headers=mine)).status_code == 200
    assert reason_of(await api.post(f"{ME}/password/codes/verify", headers=other, json={"code": REAL})) == "403:proof_invalid"
    [rows] = await database.query("SELECT count(*)::int AS n FROM password_change_proofs WHERE user_id = $1", [user_id])
    assert rows["n"] == 0


async def test_proof_pause_after_ten_tries_in_an_hour(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await with_password(api, database)
    mine = await session_headers(database, user_id)
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 10)", [f"password-step-up:pw:{user_id}"])
    paused = await api.post(f"{ME}/password/proof", headers=mine, json={"currentPassword": PASS})
    assert reason_of(paused) == "429:rate_limited"


async def test_cookie_session_proves_and_changes_without_cookie_output(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await with_password(api, database)
    session = await create_session(database, user_id, "web")
    cookie = {"cookie": f"vamo_session={session['token']}", "origin": "http://localhost:3000"}
    got = await api.post(f"{ME}/password/proof", headers=cookie, json={"currentPassword": PASS})
    assert got.status_code == 201
    assert got.headers.get("set-cookie") is None
    done = await api.post(f"{ME}/password/change", headers=cookie, json={"proof": got.json()["proof"], "password": NEXT})
    assert done.json()["changed"] is True
