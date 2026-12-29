import asyncio
import datetime
from datetime import timedelta
from uuid import uuid4

import httpx

from app.core import clock, db
from app.domains.accounts.service.chat_boundary import chat_boundary_of
from app.domains.accounts.service.sessions import create_session, prune_sessions
from app.domains.accounts.types import SessionKind
from tests import world
from tests.stories.conftest import fresh_phone, onboard_player, signup

AUTH = "/v1/auth"
ME = "/v1/me"
PASS = "a-long-pass-phrase-9"
REAL = "000000"
TA = "a1" * 32
TB = "b2" * 32
TC = "c3" * 32


def reason_of(response: httpx.Response) -> str:
    body = response.json()
    error = body.get("error", {})
    details = error.get("details") or {}
    return f"{response.status_code}:{details.get('reason', error.get('code'))}"


async def onboarded(api: httpx.AsyncClient, database: db.Db, name: str = "Maya") -> tuple[str, str]:
    phone = fresh_phone()
    token = await signup(api, phone, f"{name} Holder")
    headers = {"authorization": f"Bearer {token}"}
    changed = await api.put(f"{ME}/password", headers=headers, json={"password": PASS, "currentPassword": "secret-pw-1"})
    assert changed.status_code == 200, changed.text[:200]
    await onboard_player(api, token, f"{name} Holder")
    [user] = await database.query("SELECT id FROM users WHERE phone = $1", [phone])
    return user["id"], phone


async def fresh_session(api: httpx.AsyncClient, database: db.Db, user_id: str, kind: SessionKind = "app") -> dict:
    return await create_session(database, user_id, kind)


def headers_for(session: dict) -> dict[str, str]:
    return {"authorization": f"Bearer {session['token']}"}


async def alive(api: httpx.AsyncClient, token: str) -> bool:
    return (await api.get(f"{ME}/account", headers={"authorization": f"Bearer {token}"})).status_code == 200


async def device_tokens(database: db.Db, user_id: str) -> list[str]:
    rows = await database.query("SELECT token FROM devices WHERE user_id = $1 ORDER BY token", [user_id])
    return [row["token"] for row in rows]


async def register(api: httpx.AsyncClient, session: dict, token: str = TA) -> dict:
    answer = await api.post("/v1/devices", headers=headers_for(session), json={"token": token, "environment": "sandbox"})
    assert answer.status_code == 201, answer.text[:200]
    return answer.json()["signOutProof"]


async def rotate(api: httpx.AsyncClient, refresh_token: str) -> dict:
    answer = await api.post(f"{AUTH}/refresh", json={"refreshToken": refresh_token})
    assert answer.status_code == 200, answer.text[:200]
    return answer.json()["session"]


async def test_refresh_token_sign_out_revokes_session_and_its_device_only(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    await register(api, session, TA)
    await register(api, session, TB)
    assert await alive(api, session["token"]) is True
    out = await api.post(f"{AUTH}/sign-out", headers=headers_for(session), json={"token": session["refreshToken"], "deviceToken": TA})
    assert out.status_code == 204
    assert await alive(api, session["token"]) is False
    assert await device_tokens(database, user_id) == [TB]


async def test_access_token_signs_out_and_no_device_token_leaves_devices(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    first = await fresh_session(api, database, user_id)
    await register(api, first, TA)
    assert (await api.post(f"{AUTH}/sign-out", headers=headers_for(first))).status_code == 204
    assert await alive(api, first["token"]) is False
    assert await device_tokens(database, user_id) == [TA]
    second = await fresh_session(api, database, user_id)
    await register(api, second, TA)
    assert (await api.post(f"{AUTH}/sign-out", headers=headers_for(second), json={"deviceToken": TA})).status_code == 204
    assert await device_tokens(database, user_id) == []


async def test_someone_elses_device_token_survives_my_sign_out(api: httpx.AsyncClient, database: db.Db) -> None:
    maya_id, _ = await onboarded(api, database, "Maya")
    sam_id, _ = await onboarded(api, database, "Sam")
    maya = await fresh_session(api, database, maya_id)
    sam = await fresh_session(api, database, sam_id)
    await register(api, maya, TA)
    await register(api, sam, TA)
    assert await device_tokens(database, maya_id) == []
    assert await device_tokens(database, sam_id) == [TA]
    assert (await api.post(f"{AUTH}/sign-out", headers=headers_for(maya), json={"token": maya["refreshToken"], "deviceToken": TA})).status_code == 204
    assert await alive(api, maya["token"]) is False
    assert await device_tokens(database, sam_id) == [TA]


async def test_sign_out_with_no_valid_session_is_a_quiet_noop(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    proof = await register(api, session, TA)
    assert (await api.post(f"{AUTH}/sign-out", json={"deviceToken": TA})).status_code == 204
    assert (await api.post(f"{AUTH}/sign-out", headers={"authorization": "Bearer aus_none.not-a-secret"}, json={"deviceToken": TA})).status_code == 204
    assert (await api.post(f"{AUTH}/sign-out", headers={"authorization": "Bearer not-a-token-at-all"}, json={"deviceToken": TA})).status_code == 204
    assert await device_tokens(database, user_id) == [TA]
    assert await alive(api, session["token"]) is True
    [row] = await database.query("SELECT used_at IS NOT NULL AS used FROM sign_out_proofs WHERE id = $1", [proof["proof"].split("-")[0]])
    assert row["used"] is False


async def test_malformed_device_token_never_blocks_sign_out(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    await register(api, session, TA)
    short = await api.post(f"{AUTH}/sign-out", headers=headers_for(session), json={"token": session["refreshToken"], "deviceToken": "short"})
    assert short.status_code == 204
    long = await api.post(f"{AUTH}/sign-out", headers=headers_for(session), json={"token": session["refreshToken"], "deviceToken": "x" * 64})
    assert long.status_code == 204
    assert await alive(api, session["token"]) is False
    assert await device_tokens(database, user_id) == [TA]


async def test_device_token_matches_trimmed_and_case_insensitively(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    await register(api, session, TC)
    out = await api.post(f"{AUTH}/sign-out", headers=headers_for(session), json={"token": session["refreshToken"], "deviceToken": f"  {TC.upper()}  "})
    assert out.status_code == 204
    assert await device_tokens(database, user_id) == []


async def test_after_a_lost_rotation_the_old_refresh_token_still_signs_out(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    await register(api, session, TA)
    rotated = await rotate(api, session["refreshToken"])
    assert await alive(api, session["token"]) is False
    assert await alive(api, rotated["token"]) is True
    out = await api.post(f"{AUTH}/sign-out", headers=headers_for({"token": rotated["token"]}), json={"token": session["refreshToken"], "deviceToken": TA})
    assert out.status_code == 204
    assert await alive(api, rotated["token"]) is False
    assert await device_tokens(database, user_id) == []


async def test_stale_access_token_cannot_revoke_a_rotated_session(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    rotated = await rotate(api, session["refreshToken"])
    assert (await api.post(f"{AUTH}/sign-out", headers=headers_for(session))).status_code in (204, 401)
    assert await alive(api, rotated["token"]) is True


async def test_current_refresh_token_signs_out_and_retry_is_harmless(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    await register(api, session, TA)
    rotated = await rotate(api, session["refreshToken"])
    body = {"token": rotated["refreshToken"], "deviceToken": TA}
    assert (await api.post(f"{AUTH}/sign-out", headers=headers_for({"token": rotated["token"]}), json=body)).status_code == 204
    assert (await api.post(f"{AUTH}/sign-out", headers=headers_for({"token": rotated["token"]}), json=body)).status_code == 204
    assert await alive(api, rotated["token"]) is False
    assert await device_tokens(database, user_id) == []


async def test_two_rotations_old_refresh_token_matches_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    await register(api, session, TA)
    once = await rotate(api, session["refreshToken"])
    twice = await rotate(api, once["refreshToken"])
    out = await api.post(f"{AUTH}/sign-out", headers=headers_for({"token": twice["token"]}), json={"token": session["refreshToken"], "deviceToken": TA})
    assert out.status_code == 204
    assert await alive(api, twice["token"]) is True
    assert await device_tokens(database, user_id) == [TA]


async def test_register_mints_a_bound_proof_and_stores_only_its_hash(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    minted = await register(api, session, TA)
    assert minted["proof"].startswith("sop_")
    [row] = await database.query("SELECT * FROM sign_out_proofs")
    dump = str(dict(row))
    assert minted["proof"].split("-")[1] not in dump
    assert len(row["secret_hash"]) == 64
    [device] = await database.query("SELECT registration FROM devices WHERE user_id = $1", [user_id])
    assert row["device_registration"] == device["registration"]


async def test_web_and_revoked_sessions_mint_no_proof(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    web = await fresh_session(api, database, user_id, "web")
    answer = await api.post("/v1/devices", headers=headers_for(web), json={"token": TA, "environment": "sandbox"})
    assert answer.json()["signOutProof"] is None
    session = await fresh_session(api, database, user_id)
    await database.query("UPDATE auth_sessions SET revoked_at = now() WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')", [session["token"]])
    assert (await api.post("/v1/devices", headers=headers_for(session), json={"token": TB, "environment": "sandbox"})).status_code == 401
    [n] = await database.query("SELECT count(*)::int AS n FROM sign_out_proofs")
    assert n["n"] == 0


async def test_only_the_latest_three_proofs_survive(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    for token in (TA, TB, TC, "d4" * 32, "e5" * 32):
        await register(api, session, token)
    [n] = await database.query("SELECT count(*)::int AS n FROM sign_out_proofs")
    assert n["n"] == 3


async def test_redeem_signs_out_exactly_that_session_and_registration(api: httpx.AsyncClient, database: db.Db) -> None:
    maya_id, _ = await onboarded(api, database, "Maya")
    dana_id, _ = await onboarded(api, database, "Dana")
    mine = await fresh_session(api, database, maya_id)
    second = await fresh_session(api, database, maya_id)
    hers = await fresh_session(api, database, dana_id)
    proof = await register(api, mine, TA)
    await register(api, hers, TB)
    assert (await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": proof["proof"]})).status_code == 204
    assert await alive(api, mine["token"]) is False
    assert await alive(api, second["token"]) is True
    assert await alive(api, hers["token"]) is True
    assert await device_tokens(database, maya_id) == []
    assert await device_tokens(database, dana_id) == [TB]
    [row] = await database.query("SELECT used_at IS NOT NULL AS used FROM sign_out_proofs WHERE id = $1", [proof["proof"].split("-")[0]])
    assert row["used"] is True


async def test_redeem_twice_and_at_once_is_harmless(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    proof = await register(api, session, TA)
    first, second = await asyncio.gather(
        api.post(f"{AUTH}/sign-out/with-proof", json={"proof": proof["proof"]}),
        api.post(f"{AUTH}/sign-out/with-proof", json={"proof": proof["proof"]}),
    )
    assert [first.status_code, second.status_code] == [204, 204]
    assert (await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": proof["proof"]})).status_code == 204
    assert await alive(api, session["token"]) is False


async def test_gone_session_is_a_quiet_redeem_success(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    proof = await register(api, session, TA)
    [sid] = await database.query("SELECT id FROM auth_sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1", [user_id])
    await database.query("DELETE FROM auth_sessions WHERE id = $1", [sid["id"]])
    assert (await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": proof["proof"]})).status_code == 204
    assert await device_tokens(database, user_id) == []


async def test_bad_proofs_are_one_refusal_and_change_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    proof = await register(api, session, TA)
    pid = proof["proof"].split("-")[0]
    wrong = f"{pid}-{'0' * 64}"
    unknown = f"sop_{'1' * 32}-{'2' * 64}"
    for bad in ("", "x", proof["proof"].upper(), f"{proof['proof']}0", wrong, unknown):
        assert reason_of(await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": bad})) == "400:invalid_sign_out_proof"
    await database.query("UPDATE sign_out_proofs SET expires_at = $1", [clock.now() - timedelta(seconds=1)])
    expired = await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": proof["proof"]})
    assert reason_of(expired) == "400:invalid_sign_out_proof"
    assert expired.json()["error"]["message"] == (await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": wrong})).json()["error"]["message"]
    assert await alive(api, session["token"]) is True
    assert await device_tokens(database, user_id) == [TA]


async def test_proof_is_not_a_session_token(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    proof = await register(api, session, TA)
    assert (await api.get(f"{ME}/account", headers={"authorization": f"Bearer {proof['proof']}"})).status_code == 401
    assert (await api.post(f"{AUTH}/refresh", json={"refreshToken": proof["proof"]})).status_code == 401
    assert (await api.post(f"{AUTH}/sign-out", headers={"authorization": f"Bearer {proof['proof']}"}, json={"deviceToken": TA})).status_code == 204
    assert await alive(api, session["token"]) is True
    assert await device_tokens(database, user_id) == [TA]
    [row] = await database.query("SELECT used_at IS NOT NULL AS used FROM sign_out_proofs WHERE id = $1", [proof["proof"].split("-")[0]])
    assert row["used"] is False


async def test_session_tokens_are_not_proofs(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    await register(api, session, TA)
    for token in (session["token"], session["refreshToken"]):
        assert reason_of(await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": token})) == "400:invalid_sign_out_proof"
    assert await alive(api, session["token"]) is True


async def test_old_proof_leaves_a_newer_registration_alone(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    old = await register(api, session, TA)
    await register(api, session, TA)
    [registration] = await database.query("SELECT registration FROM devices WHERE user_id = $1", [user_id])
    assert (await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": old["proof"]})).status_code == 204
    assert await device_tokens(database, user_id) == [TA]
    [same] = await database.query("SELECT registration FROM devices WHERE user_id = $1", [user_id])
    assert same["registration"] == registration["registration"]
    assert await alive(api, session["token"]) is False


async def test_takeover_by_another_account_limits_the_first_proof(api: httpx.AsyncClient, database: db.Db) -> None:
    maya_id, _ = await onboarded(api, database, "Maya")
    dana_id, _ = await onboarded(api, database, "Dana")
    maya = await fresh_session(api, database, maya_id)
    dana = await fresh_session(api, database, dana_id)
    mine = await register(api, maya, TA)
    await register(api, dana, TA)
    [before] = await database.query("SELECT user_id FROM devices WHERE token = $1", [TA])
    assert before["user_id"] == dana_id
    assert (await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": mine["proof"]})).status_code == 204
    assert await device_tokens(database, dana_id) == [TA]
    assert await alive(api, maya["token"]) is False
    assert await alive(api, dana["token"]) is True


async def test_replies_and_tables_keep_no_proof_secret(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    registered = (await api.post("/v1/devices", headers=headers_for(session), json={"token": TA, "environment": "sandbox"})).json()
    secret = registered["signOutProof"]["proof"].split("-")[1]
    assert session["token"] not in str(registered)
    assert session["refreshToken"] not in str(registered)
    assert (await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": registered["signOutProof"]["proof"]})).status_code == 204
    proofs = await database.query("SELECT * FROM sign_out_proofs")
    sessions = await database.query("SELECT * FROM auth_sessions")
    registered_devices = await database.query("SELECT * FROM devices")
    dump = str(proofs) + str(sessions) + str(registered_devices)
    assert secret not in dump
    assert registered["signOutProof"]["proof"] not in dump
    wrong = await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": f"sop_{'3' * 32}-{secret}"})
    assert secret not in str(wrong.json())


async def test_legacy_sign_out_only_unlinks_what_its_session_wrote(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    old = await fresh_session(api, database, user_id)
    fresh = await fresh_session(api, database, user_id)
    await register(api, old, TA)
    await register(api, fresh, TA)
    before = await device_tokens(database, user_id)
    assert (await api.post(f"{AUTH}/sign-out", headers=headers_for(old), json={"token": old["refreshToken"], "deviceToken": TA})).status_code == 204
    assert await alive(api, old["token"]) is False
    assert await alive(api, fresh["token"]) is True
    assert await device_tokens(database, user_id) == before
    assert (await api.post(f"{AUTH}/sign-out", headers=headers_for(fresh), json={"token": fresh["refreshToken"], "deviceToken": TA})).status_code == 204
    assert await device_tokens(database, user_id) == []


async def test_sign_out_proof_endpoint_binds_this_sessions_registration(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    plain = await api.post(f"{AUTH}/sign-out/proof", headers=headers_for(session), json={})
    assert plain.json()["signOutProof"]["proof"].startswith("sop_")
    [none_row] = await database.query(
        "SELECT device_registration AS r FROM sign_out_proofs WHERE id = $1", [plain.json()["signOutProof"]["proof"].split("-")[0]]
    )
    assert none_row["r"] is None
    await register(api, session, TA)
    bound = await api.post(f"{AUTH}/sign-out/proof", headers=headers_for(session), json={"deviceToken": TA})
    [bound_row] = await database.query(
        "SELECT device_registration AS r FROM sign_out_proofs WHERE id = $1", [bound.json()["signOutProof"]["proof"].split("-")[0]]
    )
    [device] = await database.query("SELECT registration FROM devices WHERE user_id = $1", [user_id])
    assert bound_row["r"] == device["registration"]
    other = await api.post(f"{AUTH}/sign-out/proof", headers=headers_for(session), json={"deviceToken": TB})
    [other_row] = await database.query(
        "SELECT device_registration AS r FROM sign_out_proofs WHERE id = $1", [other.json()["signOutProof"]["proof"].split("-")[0]]
    )
    assert other_row["r"] is None


async def test_proof_never_outlives_the_refresh(api: httpx.AsyncClient, database: db.Db) -> None:

    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    [sid] = await database.query("SELECT id FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')", [session["token"]])
    await database.query("UPDATE auth_sessions SET refresh_expires_at = $2 WHERE id = $1", [sid["id"], clock.now() + timedelta(days=2)])
    minted = await register(api, session, TA)
    expires = datetime.datetime.fromisoformat(minted["expiresAt"])
    now = world.now_utc()
    assert (expires - now).days < 3


async def test_duplicate_after_fresh_sign_in_touches_nothing_new(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    old = await fresh_session(api, database, user_id)
    proof = await register(api, old, TA)
    assert (await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": proof["proof"]})).status_code == 204
    fresh = await fresh_session(api, database, user_id)
    await register(api, fresh, TA)
    before = await device_tokens(database, user_id)
    assert (await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": proof["proof"]})).status_code == 204
    assert await device_tokens(database, user_id) == before
    assert await alive(api, fresh["token"]) is True


async def test_prune_clears_spent_and_lapsed_proofs(api: httpx.AsyncClient, database: db.Db) -> None:

    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    await register(api, session, TA)
    await database.query("UPDATE sign_out_proofs SET expires_at = $2 WHERE user_id = $1", [user_id, clock.now() - timedelta(days=2)])
    await register(api, session, TB)
    await prune_sessions(database)
    [live] = await database.query("SELECT count(*)::int AS n FROM sign_out_proofs WHERE expires_at > now()")
    assert live["n"] == 1
    await database.query("UPDATE sign_out_proofs SET used_at = $2 WHERE user_id = $1", [user_id, clock.now() - timedelta(days=2)])
    await prune_sessions(database)
    assert await database.query("SELECT 1 FROM sign_out_proofs") == []


async def test_crafted_binding_cannot_move_the_proof(api: httpx.AsyncClient, database: db.Db) -> None:
    maya_id, _ = await onboarded(api, database, "Maya")
    dana_id, _ = await onboarded(api, database, "Dana")
    maya = await fresh_session(api, database, maya_id)
    dana = await fresh_session(api, database, dana_id)
    await register(api, dana, TB)
    proof = await register(api, maya, TA)
    await database.query(
        "UPDATE sign_out_proofs SET device_registration = (SELECT registration FROM devices WHERE token = $1) WHERE id = $2",
        [TB, proof["proof"].split("-")[0]],
    )
    assert (await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": proof["proof"]})).status_code == 204
    assert await alive(api, dana["token"]) is True
    assert sorted(await device_tokens(database, maya_id) + await device_tokens(database, dana_id)) == [TA, TB]


async def test_second_session_binds_nothing_but_its_own(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    first = await fresh_session(api, database, user_id)
    second = await fresh_session(api, database, user_id)
    await register(api, first, TA)
    crossed = await api.post(f"{AUTH}/sign-out/proof", headers=headers_for(second), json={"deviceToken": TA})
    [crossed_row] = await database.query(
        "SELECT device_registration AS r FROM sign_out_proofs WHERE id = $1", [crossed.json()["signOutProof"]["proof"].split("-")[0]]
    )
    assert crossed_row["r"] is None
    assert (await api.post(f"{AUTH}/sign-out/with-proof", json={"proof": crossed.json()["signOutProof"]["proof"]})).status_code == 204
    assert await device_tokens(database, user_id) == [TA]
    assert await alive(api, second["token"]) is False
    own = await api.post(f"{AUTH}/sign-out/proof", headers=headers_for(first), json={"deviceToken": TA})
    [own_row] = await database.query("SELECT device_registration AS r FROM sign_out_proofs WHERE id = $1", [own.json()["signOutProof"]["proof"].split("-")[0]])
    [device] = await database.query("SELECT registration FROM devices WHERE user_id = $1", [user_id])
    assert own_row["r"] == device["registration"]


async def test_registration_remembers_its_session(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    first = await fresh_session(api, database, user_id)
    second = await fresh_session(api, database, user_id)
    await register(api, first, TA)
    [writer] = await database.query("SELECT registration_session AS s FROM devices")
    [first_id] = await database.query("SELECT id FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')", [first["token"]])
    assert writer["s"] == first_id["id"]
    await register(api, second, TA)
    [rewriter] = await database.query("SELECT registration_session AS s FROM devices")
    [second_id] = await database.query("SELECT id FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')", [second["token"]])
    assert rewriter["s"] == second_id["id"]


async def test_row_from_before_sessions_still_unlinks(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    await register(api, session, TA)
    await database.query("UPDATE devices SET registration_session = NULL, registration = NULL")
    assert (await api.post(f"{AUTH}/sign-out", headers=headers_for(session), json={"token": session["refreshToken"], "deviceToken": TA})).status_code == 204
    assert await device_tokens(database, user_id) == []


async def test_expired_session_cannot_register(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    await database.query(
        "UPDATE auth_sessions SET access_expires_at = $2 WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')",
        [session["token"], clock.now() - timedelta(seconds=1)],
    )
    assert (await api.post("/v1/devices", headers=headers_for(session), json={"token": TA, "environment": "sandbox"})).status_code == 401
    assert await device_tokens(database, user_id) == []


async def test_refused_register_keeps_the_earlier_registration(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    await register(api, session, TA)
    before = await database.query("SELECT token, registration FROM devices ORDER BY token")
    await database.query("UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1", [user_id])
    refused = await api.post("/v1/devices", headers=headers_for(session), json={"token": TA, "environment": "sandbox"})
    assert refused.status_code == 401
    assert await database.query("SELECT token, registration FROM devices ORDER BY token") == before


async def test_prune_keeps_devices_when_sessions_lapse(api: httpx.AsyncClient, database: db.Db) -> None:

    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    await register(api, session, TA)
    [sid] = await database.query("SELECT id FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')", [session["token"]])
    await database.query("UPDATE auth_sessions SET refresh_expires_at = $2 WHERE id = $1", [sid["id"], clock.now() - timedelta(days=1)])
    await prune_sessions(database)
    assert await database.query("SELECT 1 FROM auth_sessions WHERE id = $1", [sid["id"]]) == []
    assert await device_tokens(database, user_id) == [TA]


async def test_failed_sign_out_changes_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    await register(api, session, TA)
    await database.query("CREATE OR REPLACE FUNCTION abort_device_delete() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'no'; END; $$ LANGUAGE plpgsql")
    await database.query("CREATE TRIGGER abort_device_delete BEFORE DELETE ON devices FOR EACH ROW EXECUTE FUNCTION abort_device_delete()")
    try:
        failed = await api.post(f"{AUTH}/sign-out", headers=headers_for(session), json={"token": session["refreshToken"], "deviceToken": TA})
        assert failed.status_code == 500
    finally:
        await database.query("DROP TRIGGER abort_device_delete ON devices")
    assert await alive(api, session["token"]) is True
    assert await device_tokens(database, user_id) == [TA]


async def test_register_on_a_revoked_session_is_refused_and_writes_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    await database.query("UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1", [user_id])
    refused = await api.post("/v1/devices", headers=headers_for(session), json={"token": TA, "environment": "sandbox"})
    assert refused.status_code == 401
    assert refused.json()["error"]["details"]["reason"] == "session_expired"
    [devices] = await database.query("SELECT count(*)::int AS n FROM devices")
    assert devices["n"] == 0
    [proofs] = await database.query("SELECT count(*)::int AS n FROM sign_out_proofs")
    assert proofs["n"] == 0


async def test_body_token_wins_over_the_bearer(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    keeper = await fresh_session(api, database, user_id)
    passing = await fresh_session(api, database, user_id)
    keyed = {**headers_for(keeper), "Idempotency-Key": uuid4().hex}
    out = await api.post(f"{AUTH}/sign-out", headers=keyed, json={"token": passing["refreshToken"]})
    assert out.status_code == 204, out.text[:200]
    assert await alive(api, keeper["token"]) is True
    assert await alive(api, passing["token"]) is False


async def test_stale_web_session_is_touched_on_use(api: httpx.AsyncClient, database: db.Db) -> None:

    user_id, _ = await onboarded(api, database)
    web = await fresh_session(api, database, user_id, "web")
    [sid] = await database.query("SELECT id FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')", [web["token"]])
    await database.query("UPDATE auth_sessions SET last_used_at = $2 WHERE id = $1", [sid["id"], clock.now() - timedelta(days=2)])
    assert await alive(api, web["token"]) is True
    [row] = await database.query("SELECT last_used_at > $2 AS fresh FROM auth_sessions WHERE id = $1", [sid["id"], clock.now() - timedelta(hours=1)])
    assert row["fresh"] is True


async def test_refresh_swaps_the_token_and_mismatch_revokes(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    swapped = await api.post(f"{AUTH}/refresh", json={"refreshToken": session["refreshToken"]})
    assert swapped.status_code == 200
    assert (await api.get(f"{ME}/account", headers={"authorization": f"Bearer {swapped.json()['session']['token']}"})).status_code == 200
    assert reason_of(await api.post(f"{AUTH}/refresh", json={"refreshToken": "junk"})) == "401:sign_in_required"
    session_id = session["refreshToken"].split(".")[0]
    forged = await api.post(f"{AUTH}/refresh", json={"refreshToken": f"{session_id}.{'0' * 43}"})
    assert reason_of(forged) == "401:sign_in_required"
    [row] = await database.query("SELECT revoked_at FROM auth_sessions WHERE id = $1", [session_id])
    assert row["revoked_at"] is not None


async def test_sign_out_refuses_another_sessions_page(api: httpx.AsyncClient, database: db.Db) -> None:

    user_id, _ = await onboarded(api, database)
    first = await fresh_session(api, database, user_id)
    second = await fresh_session(api, database, user_id)
    first_id = first["refreshToken"].split(".")[0]
    second_headers = {"authorization": f"Bearer {second['token']}", "x-page-session": chat_boundary_of(first_id)}
    refused = await api.post(f"{AUTH}/sign-out", headers=second_headers, json={})
    assert reason_of(refused) == "401:session_changed"
    assert await alive(api, first["token"]) is True
    assert await alive(api, second["token"]) is True
    own_headers = {"authorization": f"Bearer {second['token']}", "x-page-session": chat_boundary_of(second["refreshToken"].split(".")[0])}
    assert (await api.post(f"{AUTH}/sign-out", headers=own_headers, json={})).status_code == 204


async def test_browser_sign_out_drops_the_cookie(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    done = await api.post(f"{AUTH}/sign-out", headers={"authorization": f"Bearer {session['token']}", "origin": "http://localhost:3000"}, json={})
    assert done.status_code == 204
    assert "vamo_session=" in (done.headers.get("set-cookie") or "")


async def test_signed_in_account_is_returned_with_sign_in(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id)
    me = await api.get(f"{AUTH}/session", headers={"authorization": f"Bearer {session['token']}"})
    assert me.status_code == 200
    assert me.json()["userId"] == user_id


async def test_lapsed_reset_window_revokes_the_session(api: httpx.AsyncClient, database: db.Db) -> None:
    _user_id, phone = await onboarded(api, database)
    await api.post(f"{AUTH}/codes", json={"phone": phone, "intent": "resetPassword"})
    restricted = await api.post(f"{AUTH}/codes/verify", json={"phone": phone, "code": REAL, "intent": "resetPassword"})
    assert restricted.status_code == 201
    headers = {"authorization": f"Bearer {restricted.json()['session']['token']}"}
    await database.query(
        "UPDATE auth_sessions SET password_reset_until = $1 WHERE access_hash = encode(sha256(convert_to($2, 'UTF8')), 'hex')",
        [clock.now() - timedelta(minutes=1), restricted.json()["session"]["token"]],
    )
    assert (await api.get(f"{ME}/account", headers=headers)).status_code == 401
    [revoked] = await database.query(
        "SELECT revoked_at IS NOT NULL AS gone FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')",
        [restricted.json()["session"]["token"]],
    )
    assert revoked["gone"] is True


def web_cookie(session: dict) -> dict[str, str]:
    return {"cookie": f"vamo_session={session['token']}", "origin": "http://localhost:3000"}


async def web_session_id(database: db.Db, session: dict) -> str:
    [row] = await database.query("SELECT id FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')", [session["token"]])
    return row["id"]


async def test_cookie_sign_out_with_matching_boundary_revokes_and_keeps_the_cookie(api: httpx.AsyncClient, database: db.Db) -> None:

    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id, "web")
    session_id = await web_session_id(database, session)
    done = await api.post(f"{AUTH}/sign-out", headers={**web_cookie(session), "x-page-session": chat_boundary_of(session_id)}, json={})
    assert done.status_code == 204
    assert done.headers.get("set-cookie") is None
    assert await alive(api, session["token"]) is False


async def test_cookie_sign_out_refuses_another_accounts_boundary(api: httpx.AsyncClient, database: db.Db) -> None:

    maya_id, _ = await onboarded(api, database)
    lee_id, _ = await onboarded(api, database, "Lee")
    maya = await fresh_session(api, database, maya_id, "web")
    lee = await fresh_session(api, database, lee_id, "web")
    maya_id_of = await web_session_id(database, maya)
    refused = await api.post(f"{AUTH}/sign-out", headers={**web_cookie(lee), "x-page-session": chat_boundary_of(maya_id_of)}, json={})
    assert reason_of(refused) == "401:session_changed"
    assert await alive(api, lee["token"]) is True


async def test_bound_sign_out_without_cookie_succeeds_quietly(api: httpx.AsyncClient, database: db.Db) -> None:

    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id, "web")
    session_id = await web_session_id(database, session)
    done = await api.post(f"{AUTH}/sign-out", headers={"origin": "http://localhost:3000", "x-page-session": chat_boundary_of(session_id)}, json={})
    assert done.status_code == 204
    assert done.headers.get("set-cookie") is None
    assert await alive(api, session["token"]) is True


async def test_cookie_sign_out_without_boundary_clears_and_revokes(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id, "web")
    done = await api.post(f"{AUTH}/sign-out", headers=web_cookie(session), json={})
    assert done.status_code == 204
    assert "vamo_session=" in (done.headers.get("set-cookie") or "")
    assert "Max-Age=0" in (done.headers.get("set-cookie") or "")
    assert await alive(api, session["token"]) is False


async def test_lapsed_cookie_sign_out_with_boundary_succeeds(api: httpx.AsyncClient, database: db.Db) -> None:

    user_id, _ = await onboarded(api, database)
    session = await fresh_session(api, database, user_id, "web")
    session_id = await web_session_id(database, session)
    assert (await api.post(f"{AUTH}/sign-out", headers={**web_cookie(session), "x-page-session": chat_boundary_of(session_id)}, json={})).status_code == 204
    assert await alive(api, session["token"]) is False
    again = await api.post(f"{AUTH}/sign-out", headers={**web_cookie(session), "x-page-session": chat_boundary_of(session_id)}, json={})
    assert again.status_code == 204


async def test_sign_out_binds_to_the_bearer_not_the_cookie(api: httpx.AsyncClient, database: db.Db) -> None:

    user_id, _ = await onboarded(api, database)
    first = await fresh_session(api, database, user_id, "web")
    second = await fresh_session(api, database, user_id, "web")
    second_id = await web_session_id(database, second)
    headers = {"authorization": f"Bearer {second['token']}", **web_cookie(first), "x-page-session": chat_boundary_of(second_id)}
    assert (await api.post(f"{AUTH}/sign-out", headers=headers, json={})).status_code == 204
    assert await alive(api, first["token"]) is True
    assert await alive(api, second["token"]) is False


async def test_bearer_and_cookie_resolve_the_same_account(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    app_session = await fresh_session(api, database, user_id, "app")
    web_session = await fresh_session(api, database, user_id, "web")
    via_bearer = await api.get(f"{AUTH}/session", headers={"authorization": f"Bearer {app_session['token']}"})
    via_cookie = await api.get(f"{AUTH}/session", headers=web_cookie(web_session))
    assert via_bearer.status_code == 200
    assert via_bearer.json() == via_cookie.json()


async def test_bearer_wins_over_another_users_cookie(api: httpx.AsyncClient, database: db.Db) -> None:
    maya_id, _ = await onboarded(api, database)
    sam_id, _ = await onboarded(api, database, "Sam")
    maya = await fresh_session(api, database, maya_id, "app")
    sam_web = await fresh_session(api, database, sam_id, "web")
    me = await api.get(f"{AUTH}/session", headers={"authorization": f"Bearer {maya['token']}", **web_cookie(sam_web)})
    assert me.json()["userId"] == maya_id


async def test_empty_bearer_is_refused_as_expired(api: httpx.AsyncClient, database: db.Db) -> None:
    empty = {"authorization": "Bearer "}
    assert (await api.get(f"{AUTH}/session", headers=empty)).json() is None
    assert reason_of(await api.get("/v1/levels", headers=empty)) == "401:session_expired"
    assert (await api.get(f"{ME}/account", headers=empty)).status_code == 401


async def test_garbage_authorization_falls_back_to_the_cookie(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    web_session = await fresh_session(api, database, user_id, "web")
    me = await api.get(f"{AUTH}/session", headers={"authorization": "Token xyz", **web_cookie(web_session)})
    assert me.json()["userId"] == user_id


async def test_cookie_writes_need_an_origin_but_reads_do_not(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _ = await onboarded(api, database)
    web_session = await fresh_session(api, database, user_id, "web")
    cookie = {"cookie": f"vamo_session={web_session['token']}"}
    assert (await api.get(f"{AUTH}/session", headers=cookie)).json()["userId"] == user_id
    assert reason_of(await api.post(f"{AUTH}/sign-out", headers=cookie, json={})) == "403:forbidden"
    assert await alive(api, web_session["token"]) is True
