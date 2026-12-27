import httpx

from app.core import db
from tests.stories.conftest import OTP, fresh_phone, onboard_player, signup


async def test_sign_out_reset_phone_change_and_delete(api: httpx.AsyncClient, database: db.Db) -> None:
    phone = fresh_phone()
    token = await signup(api, phone, "Maya Chen")
    headers = {"authorization": f"Bearer {token}"}
    await onboard_player(api, token, "Maya Chen")
    [me] = await database.query("SELECT id FROM users WHERE phone = $1", [phone])

    gone = await api.post("/v1/auth/sign-out", headers=headers, json={})
    assert gone.is_success, gone.text[:200]
    locked = await api.get("/v1/me/account", headers=headers)
    assert locked.status_code == 401, locked.text[:200]

    sent = await api.post("/v1/auth/sign-in-codes", json={"phone": phone, "purpose": "resetPassword"})
    assert sent.is_success, sent.text[:200]
    proven = await api.post("/v1/auth/sign-in-codes/verify", json={"phone": phone, "code": OTP})
    assert proven.is_success, proven.text[:200]
    reset_headers = {"authorization": f"Bearer {proven.json()['session']['token']}"}
    reset = await api.post("/v1/auth/password-reset", headers=reset_headers, json={"password": "brand-new-pw"})
    assert reset.is_success, reset.text[:200]
    with_password = await api.post("/v1/auth/sign-in", json={"phone": phone, "password": "brand-new-pw"})
    assert with_password.is_success, with_password.text[:200]
    fresh = {"authorization": f"Bearer {with_password.json()['session']['token']}"}

    new_phone = fresh_phone()
    started = await api.post("/v1/me/phone-change", headers=fresh, json={"phone": new_phone, "currentPassword": "brand-new-pw"})
    assert started.is_success, started.text[:200]
    moved = await api.post("/v1/me/phone-change/verify", headers=fresh, json={"phone": new_phone, "code": OTP})
    assert moved.is_success, moved.text[:200]
    assert moved.json()["actor"]["phone"] == new_phone

    await api.post("/v1/me/account/delete/codes", headers=fresh)
    proof = (await api.post("/v1/me/account/delete/codes/verify", headers=fresh, json={"code": "000000"})).json()["proof"]
    deleted = await api.post("/v1/me/account/delete", headers=fresh, json={"confirm": "DELETE", "proof": proof})
    assert deleted.is_success, deleted.text[:200]
    dead = await api.get("/v1/me/account", headers=fresh)
    assert dead.status_code == 401, dead.text[:200]
    again = await api.post("/v1/auth/sign-in", json={"phone": new_phone, "password": "brand-new-pw"})
    assert again.status_code in (400, 401), again.text[:200]

    [row] = await database.query(
        "SELECT (SELECT display_name FROM users WHERE id = $1) AS name,"
        " (SELECT phone FROM users WHERE id = $1) AS phone,"
        " (SELECT count(*) FROM players WHERE (user_id = $1 OR guardian_user_id = $1) AND display_name <> 'Deleted player') AS players,"
        " (SELECT count(*) FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL) AS sessions,"
        " (SELECT count(*) FROM auth_codes WHERE phone IN ($2, $3)) AS codes",
        [me["id"], phone, new_phone],
    )
    assert (row["name"], row["phone"], row["players"], row["sessions"], row["codes"]) == ("Deleted user", None, 0, 0, 0)
