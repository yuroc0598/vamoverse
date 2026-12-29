import re
from datetime import timedelta

import httpx

from app.core import clock, db
from app.domains.accounts.service.sessions import create_session, prune_sessions
from tests import world
from tests.api.people import delete_account
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup

ME = "/v1/me"
AUTH = "/v1/auth"
PASS = "a-long-pass-phrase-9"
REAL = "000000"


async def onboarded(api: httpx.AsyncClient, database: db.Db, name: str = "Maya") -> tuple[str, str]:
    phone = fresh_phone()
    token = await signup(api, phone, f"{name} Holder")
    headers = {"authorization": f"Bearer {token}"}
    changed = await api.put(f"{ME}/password", headers=headers, json={"password": PASS, "currentPassword": "secret-pw-1"})
    assert changed.status_code == 200, changed.text[:200]
    await onboard_player(api, token, f"{name} Holder")
    [user] = await database.query("SELECT id FROM users WHERE phone = $1", [phone])
    return user["id"], token


async def test_delete_wipes_auth_traces_and_tombstones_contact(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, token = await onboarded(api, database)
    headers = {"authorization": f"Bearer {token}"}
    session = await create_session(database, user_id, "app")
    other = {"authorization": f"Bearer {session['token']}"}
    await api.post(f"{ME}/phone-change", headers=other, json={"phone": "+14155550142", "currentPassword": PASS})
    proof = await api.post(f"{ME}/password/proof", headers=other, json={"currentPassword": PASS})
    assert proof.status_code == 201
    registered = await api.post("/v1/devices", headers=other, json={"token": "ab" * 32, "environment": "sandbox"})
    assert registered.json()["signOutProof"] is not None
    deleted = await delete_account(api, other)
    assert (deleted.status_code, deleted.json()) == (200, {"deleted": True})
    [row] = await database.query("SELECT display_name, email, phone FROM users WHERE id = $1", [user_id])
    assert (row["display_name"], row["phone"]) == ("Deleted user", None)
    assert row["email"] == f"deleted+{user_id}@invalid"
    for table, column in (
        ("password_change_proofs", "user_id"),
        ("phone_change_challenges", "user_id"),
        ("phone_change_notices", "user_id"),
        ("devices", "user_id"),
        ("payment_methods", "user_id"),
    ):
        [n] = await database.query(f"SELECT count(*)::int AS n FROM {table} WHERE {column} = $1", [user_id])
        assert n["n"] == 0, table
    [live] = await database.query("SELECT count(*)::int AS n FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL", [user_id])
    assert live["n"] == 0
    assert (await api.get(f"{ME}/account", headers=headers)).status_code == 401
    assert (await api.get(f"{ME}/account", headers=other)).status_code == 401
    assert (await api.post(f"{AUTH}/sign-in", json={"phone": "+14155550142", "password": PASS})).status_code == 400


async def test_deleting_the_user_row_cascades_notices_and_challenges(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _token = await onboarded(api, database)
    other = {"authorization": f"Bearer {(await create_session(database, user_id, 'app'))['token']}"}
    await api.post(f"{ME}/phone-change", headers=other, json={"phone": "+14155550142", "currentPassword": PASS})
    await api.post(f"{ME}/phone-change/verify", headers=other, json={"phone": "+14155550142", "code": REAL})
    [before] = await database.query("SELECT (SELECT count(*) FROM phone_change_challenges) AS c, (SELECT count(*) FROM phone_change_notices) AS n")
    assert (before["c"], before["n"]) == (0, 1)
    await database.query("DELETE FROM users WHERE id = $1", [user_id])
    [after] = await database.query("SELECT (SELECT count(*) FROM phone_change_challenges) AS c, (SELECT count(*) FROM phone_change_notices) AS n")
    assert (after["c"], after["n"]) == (0, 0)


async def test_password_proofs_die_with_the_account_and_sweep_when_old(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _token = await onboarded(api, database)
    other = {"authorization": f"Bearer {(await create_session(database, user_id, 'app'))['token']}"}
    proof = await api.post(f"{ME}/password/proof", headers=other, json={"currentPassword": PASS})
    assert proof.status_code == 201
    deleted = await delete_account(api, other)
    assert deleted.json() == {"deleted": True}
    [gone] = await database.query("SELECT count(*)::int AS n FROM password_change_proofs WHERE user_id = $1", [user_id])
    assert gone["n"] == 0
    second_id, second_token = await onboarded(api, database, "Sam")
    second = {"authorization": f"Bearer {(await create_session(database, second_id, 'app'))['token']}"}
    assert (await api.post(f"{ME}/password/proof", headers=second, json={"currentPassword": PASS})).status_code == 201
    await database.query("UPDATE password_change_proofs SET expires_at = $2 WHERE user_id = $1", [second_id, clock.now() - timedelta(days=2)])
    assert await prune_sessions(database) >= 0
    [swept] = await database.query("SELECT count(*)::int AS n FROM password_change_proofs")
    assert swept["n"] == 0
    assert second_token is not None


async def test_delete_waits_for_open_bookings_then_scrubs_and_keeps_money(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    court = await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})
    assert court.status_code == 201, court.text[:200]
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text)
    assert provider is not None
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider.group(1)})
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Saturday Clinic",
            "capacity": 8,
            "priceCents": 3000,
            "methods": ["card"],
            "courtId": court.json()["id"],
            "startDate": world.in_days(2),
            "startTime": "10:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert offered.is_success, offered.text[:300]
    session_id = (await api.get("/v1/sessions", headers=coach_headers, params={"limit": 5})).json()["items"][0]["id"]
    [coach] = await database.query("SELECT user_id, id FROM providers WHERE id = $1", [provider.group(1)])
    mom_phone = fresh_phone()
    mom_headers = await onboard_player(api, await signup(api, mom_phone, "Maya Chen"), "Maya Chen")
    junior = await api.post(
        "/v1/players",
        headers=keyed(mom_headers),
        json={"displayName": "Zoe Chen", "birthYear": 2018, "gender": "female", "guardianConsent": True, "level": {"tier": "red_ball"}},
    )
    assert junior.is_success, junior.text[:200]
    me = (await api.get("/v1/players", headers=mom_headers)).json()["items"]
    mom = next(p for p in me if p["guardianUserId"] is None)
    booked = await api.post("/v1/bookings", headers=keyed(mom_headers), json={"sessionId": session_id, "playerIds": [mom["id"]], "method": "card"})
    assert booked.status_code == 201, booked.text[:300]
    booking_id = booked.json()["booking"]["id"]
    payment = re.search(r"id=(pay_[0-9a-f]+)", booked.json()["checkoutUrl"])
    assert payment is not None
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment.group(1)})
    [mom_user] = await database.query("SELECT id FROM users WHERE phone = $1", [mom_phone])
    mom_blockers = await api.get("/v1/me/account/delete/blockers", headers=keyed(mom_headers))
    assert mom_blockers.status_code == 200, mom_blockers.text[:200]
    assert mom_blockers.json()["canDelete"] is False
    assert mom_blockers.json()["toCancel"] != []
    coach_blockers = await api.get("/v1/me/account/delete/blockers", headers=keyed(coach_headers))
    assert coach_blockers.status_code == 200, coach_blockers.text[:200]
    assert coach_blockers.json()["canDelete"] is False
    undone = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(mom_headers), json={})
    assert undone.status_code == 200, undone.text[:300]
    deleted = await delete_account(api, keyed(mom_headers))
    assert (deleted.status_code, deleted.json()) == (200, {"deleted": True})
    [row] = await database.query("SELECT display_name, email, phone FROM users WHERE id = $1", [mom_user["id"]])
    assert (row["display_name"], row["phone"]) == ("Deleted user", None)
    assert row["email"] == f"deleted+{mom_user['id']}@invalid"
    [juniors] = await database.query("SELECT count(*)::int AS n FROM players WHERE guardian_user_id = $1", [mom_user["id"]])
    assert juniors["n"] == 0
    [payments] = await database.query("SELECT status FROM payments WHERE payer_user_id = $1", [mom_user["id"]])
    assert payments != []
    [methods] = await database.query("SELECT count(*)::int AS n FROM payment_methods WHERE user_id = $1", [mom_user["id"]])
    assert methods["n"] == 0
    gone = await delete_account(api, keyed(coach_headers))
    assert (gone.status_code, gone.json()) == (200, {"deleted": True})
    [offerings] = await database.query("SELECT DISTINCT status AS s FROM offerings WHERE provider_id = $1", [coach["id"]])
    assert offerings["s"] == "archived"
    [lessons] = await database.query("SELECT DISTINCT status AS s FROM sessions WHERE provider_id = $1", [coach["id"]])
    assert lessons["s"] == "cancelled"
    [listed] = await database.query("SELECT charges_enabled, listed FROM providers WHERE id = $1", [coach["id"]])
    assert (listed["charges_enabled"], listed["listed"]) == (False, False)
