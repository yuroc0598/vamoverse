import os
from urllib.parse import urlsplit

import httpx

from app.core import db, settings
from app.domains.accounts.service import me
from tests import world
from tests.api.people import HERE, on_the_phone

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


async def test_account_shows_coach_bio_as_about_me(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await world.coach("Ivy Intro")
    await database.query("UPDATE providers SET bio = 'Coach of ten years.' WHERE id = $1", [coach["providerId"]])
    account = (await api.get(f"{ME}/account", headers=await on_the_phone(coach))).json()
    assert account["aboutMe"] == "Coach of ten years."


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
        await api.post(f"{ME}/account/delete/codes", headers=_bearer(token))
        proof = (await api.post(f"{ME}/account/delete/codes/verify", headers=_bearer(token), json={"code": "000000"})).json()["proof"]
        deleted = await api.post(f"{ME}/account/delete", headers=_bearer(token), json={"confirm": "DELETE", "proof": proof})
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


async def test_me_coach_gap_row_has_no_detail_without_a_gap(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await world.coach("Gus Gap")
    headers = await on_the_phone(coach)
    await database.query("UPDATE providers SET gap_minutes = 0 WHERE user_id = $1", [coach["userId"]])
    page = (await api.get(ME, headers=headers)).json()
    settings_group = next(group for group in page["groups"] if group["key"] == "settings")
    gap = next(row for row in settings_group["rows"] if row["key"] == "coachGap")
    assert gap["detail"] is None
    await database.query("UPDATE providers SET gap_minutes = 30 WHERE user_id = $1", [coach["userId"]])
    page = (await api.get(ME, headers=headers)).json()
    settings_group = next(group for group in page["groups"] if group["key"] == "settings")
    gap = next(row for row in settings_group["rows"] if row["key"] == "coachGap")
    assert gap["detail"] == "30 min"


def test_gap_detail_spells_hours_and_minutes() -> None:
    assert [me._gap_detail(gap) for gap in (None, 0, 45, 60, 75, 175)] == [None, None, "45 min", "1 h", "1 h 15 min", "2 h 55 min"]


async def test_delete_blockers_finished_rows(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await world.coach("Alex Rivera")
    player = await world.player("Maya Chen")
    lesson = await world.lesson(coach, kind="private", capacity=1, priceCents=0, audience="adults")
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    placed = await world.booked(player, session["id"])
    camp = await world.camp(coach)
    await world.registered(player, camp)
    [event] = await database.query("SELECT id FROM events WHERE id = $1", [camp["event"]["id"]])
    blocked = (await api.get(f"{ME}/account/delete/blockers", headers=await on_the_phone(player))).json()
    assert blocked["canDelete"] is False
    [lesson_row, camp_row] = blocked["toCancel"]
    assert lesson_row["title"].endswith(" · Private lesson") and lesson_row["detail"] == ""
    assert lesson_row["path"] == f"/sessions/detail?side=play&session={session['id']}&booking={placed['booking']['id']}"
    assert camp_row["title"].endswith(" · Summer Camp") and camp_row["detail"] == ""
    assert camp_row["path"] == f"/events/{event['id']}"
    assert blocked["toSettle"] == []
    assert blocked["children"] == []
    teaching = (await api.get(f"{ME}/account/delete/blockers", headers=await on_the_phone(coach))).json()
    assert teaching["canDelete"] is False
    assert teaching["toCancel"][0]["title"].endswith(" · Private lesson")
    assert teaching["toCancel"][0]["detail"] == "1 player"
    assert teaching["toCancel"][1]["title"].endswith(" · Summer Camp")
    assert teaching["toCancel"][1]["detail"] == "1 player"
    assert teaching["toCancel"][1]["path"] == f"/events/{event['id']}"
    stranger = (await api.get(f"{ME}/account/delete/blockers", headers=await on_the_phone(await world.player("Zoe Bell")))).json()
    assert stranger == {"toCancel": [], "toSettle": [], "canDelete": True, "children": []}


async def test_delete_blockers_settle_rows(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await world.coach("Alf Owed")
    parent = await world.player("Pam Payer")
    await world.junior(parent, "Leo Payer", 2016)
    lesson = await world.lesson(coach, kind="private", capacity=1, priceCents=6000, audience="adults", methods=["cash"])
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    placed = await world.booked(parent, session["id"], method="cash")
    await database.query("UPDATE bookings SET payment_status = 'due', balance_due_cents = 6000 WHERE id = $1", [placed["booking"]["id"]])
    blocked = (await api.get(f"{ME}/account/delete/blockers", headers=await on_the_phone(parent))).json()
    assert blocked["canDelete"] is False
    assert [(r["title"], r["detail"], r["path"]) for r in blocked["toSettle"]] == [("Alf · private lesson", "$60 due", "/money")]
    assert blocked["toCancel"] == []
    assert blocked["children"] == ["Leo Payer"]
    await database.query("UPDATE bookings SET sent_method = 'venmo', sent_at = now(), sent_cents = 3500 WHERE id = $1", [placed["booking"]["id"]])
    reported = (await api.get(f"{ME}/account/delete/blockers", headers=await on_the_phone(parent))).json()
    assert [r["detail"] for r in reported["toSettle"]] == ["$35 reported · waiting for Alf"]
    teaching = (await api.get(f"{ME}/account/delete/blockers", headers=await on_the_phone(coach))).json()
    assert [(r["title"], r["detail"]) for r in teaching["toSettle"]] == [("Pam · private lesson", "$35 reported · waiting for you")]


async def test_delete_refuses_cancelled_camp_with_open_amount(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await world.coach("Cam Camp")
    player = await world.player("Rita Reg")
    camp = await world.camp(coach)
    reg = await world.registered(player, camp)
    reg_id = reg["registration"]["id"] if reg["registration"] else reg["registrations"][0]["id"]
    await database.query("UPDATE event_registrations SET status = 'cancelled', payment_status = 'due', balance_due_cents = 3000 WHERE id = $1", [reg_id])
    blocked = (await api.get(f"{ME}/account/delete/blockers", headers=await on_the_phone(player))).json()
    assert blocked["canDelete"] is False
    assert [(r["title"], r["detail"]) for r in blocked["toSettle"]] == [("Cam · Summer Camp", "$30 due")]
    refused = await api.post(f"{ME}/account/delete", headers=await on_the_phone(player), json={"confirm": "DELETE", "proof": "X"})
    assert refused.status_code == 409


async def test_delete_ignores_lessons_that_are_over(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await world.coach("Olive Over")
    player = await world.player("Pete Past")
    lesson = await world.lesson(coach, kind="private", capacity=1, priceCents=0, audience="adults")
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    placed = await world.booked(player, session["id"])
    await database.query(
        "UPDATE sessions SET starts_at = now() - interval '70 minutes', ends_at = now() - interval '10 minutes' WHERE id = $1", [session["id"]]
    )
    blocked = (await api.get(f"{ME}/account/delete/blockers", headers=await on_the_phone(player))).json()
    assert blocked == {"toCancel": [], "toSettle": [], "canDelete": True, "children": []}
    await database.query("UPDATE bookings SET payment_status = 'due', balance_due_cents = 3500 WHERE id = $1", [placed["booking"]["id"]])
    billed = (await api.get(f"{ME}/account/delete/blockers", headers=await on_the_phone(player))).json()
    assert billed["canDelete"] is False
    assert [r["detail"] for r in billed["toSettle"]] == ["$35 due"]
    assert billed["toCancel"] == []


async def test_delete_groups_coach_rows_by_lesson(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await world.coach("Gus Group")
    first = await world.player("Amy Aron")
    second = await world.player("Zed Zane")
    lesson = await world.lesson(coach)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await world.booked(first, session["id"])
    await world.booked(second, session["id"])
    teaching = (await api.get(f"{ME}/account/delete/blockers", headers=await on_the_phone(coach))).json()
    assert teaching["canDelete"] is False
    [row] = teaching["toCancel"]
    assert row["title"].endswith(" · Clinic") and row["detail"] == "2 players"
    assert row["path"] == f"/sessions/detail?side=offer&session={session['id']}"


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
        await api.post(f"{ME}/account/delete/codes", headers=_bearer(token))
        proof = (await api.post(f"{ME}/account/delete/codes/verify", headers=_bearer(token), json={"code": "000000"})).json()["proof"]
        deleted = await api.post(
            f"{ME}/account/delete", headers={**_bearer(token), "Idempotency-Key": "delete-once"}, json={"confirm": "DELETE", "proof": proof}
        )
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


async def test_delete_ignores_ended_holds_but_keeps_real_debt(api: httpx.AsyncClient, database: db.Db) -> None:
    from tests.busy_world import bulk

    settings.override(_fixture_env())
    try:
        coach = await world.coach("Hank Hold")
        lesson = await world.lesson(coach, kind="private", capacity=1, priceCents=9000, audience="adults", methods=["cash"])

        async def _seed(user_id: str, player_id: str, tag: str, rows: list[dict]) -> None:
            day0 = 1 if tag == "a" else 11
            sessions = [
                {
                    "id": f"ses_{tag}{n}",
                    "offering_id": lesson["offering"]["id"],
                    "provider_id": coach["providerId"],
                    "starts_at": f"2026-11-{day0 + n:02d}T10:00:00+00:00",
                    "ends_at": f"2026-11-{day0 + n:02d}T11:00:00+00:00",
                    "capacity": 1,
                    "price_cents": 9000,
                    "status": "scheduled",
                }
                for n in range(len(rows))
            ]
            await bulk(database, "sessions", sessions)
            await bulk(
                database,
                "bookings",
                [
                    {
                        "id": f"bkn_{tag}{n}",
                        "session_id": f"ses_{tag}{n}",
                        "offering_id": lesson["offering"]["id"],
                        "provider_id": coach["providerId"],
                        "player_id": player_id,
                        "player_name": "Holly Hold",
                        "booked_by_user_id": user_id,
                        "payment_rule": "pay_now",
                        "price_cents": 9000,
                        **row,
                    }
                    for n, row in enumerate(rows)
                ],
            )

        async def _delete(phone: dict[str, str]) -> httpx.Response:
            await api.post(f"{ME}/account/delete/codes", headers=phone)
            proof = (await api.post(f"{ME}/account/delete/codes/verify", headers=phone, json={"code": "000000"})).json()["proof"]
            return await api.post(f"{ME}/account/delete", headers=phone, json={"confirm": "DELETE", "proof": proof})

        player = await world.player("Holly Hold")
        [mine] = await database.query("SELECT id FROM players WHERE user_id = $1", [player["userId"]])
        await _seed(
            player["userId"],
            mine["id"],
            "a",
            [
                {"status": "expired", "payment_status": "due"},
                {"status": "expired", "payment_status": "due"},
                {"status": "cancelled", "payment_status": "due", "balance_due_cents": 2500},
                {"status": "confirmed", "payment_status": "due", "pay_method": "card", "card_timing": "after_session", "price_cents": 5000},
                {"status": "confirmed", "payment_status": "charging", "pay_method": "card", "card_timing": "day_before", "price_cents": 5000},
                {
                    "status": "confirmed",
                    "payment_status": "due",
                    "pay_method": "venmo",
                    "sent_method": "venmo",
                    "sent_cents": 5000,
                    "sent_at": "2026-12-20T10:00:00+00:00",
                    "price_cents": 5000,
                },
            ],
        )
        phone = await on_the_phone(player)
        blocked = (await api.get(f"{ME}/account/delete/blockers", headers=phone)).json()
        assert blocked["toCancel"] == []
        details = [r["detail"] for r in blocked["toSettle"]]
        assert len(details) == 4
        assert "$25 due" in details and "$50 due" in details
        assert not [d for d in details if "$90" in d]
        assert blocked["canDelete"] is False
        assert (await _delete(phone)).status_code == 409

        clean = await world.player("Cora Clean")
        [theirs] = await database.query("SELECT id FROM players WHERE user_id = $1", [clean["userId"]])
        await _seed(
            clean["userId"],
            theirs["id"],
            "b",
            [
                {"status": "expired", "payment_status": "due"},
                {"status": "expired", "payment_status": "due"},
            ],
        )
        clean_phone = await on_the_phone(clean)
        free = (await api.get(f"{ME}/account/delete/blockers", headers=clean_phone)).json()
        assert (free["toCancel"], free["toSettle"], free["canDelete"]) == ([], [], True)
        assert (await _delete(clean_phone)).status_code == 200
    finally:
        settings.override(None)


async def test_delete_forgets_connected_calendar(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    from app.domains.accounts.service import delete_rows as delete_rows_service
    from app.domains.calendar_sync.service import forget as real_forget

    settings.override(_fixture_env())
    try:
        phone = "+14155550155"
        await _sign_up(api, phone)
        [user] = await database.query("SELECT id FROM users WHERE phone = $1", [phone])
        await database.query(
            "INSERT INTO calendar_sync_connections (user_id, provider, state, access_token, refresh_token)"
            " VALUES ($1, 'google', 'connected', 'bogus', 'bogus')",
            [user["id"]],
        )
        token = (await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "a-long-pass-phrase-9"})).json()["session"]["token"]
        calls = []
        real = real_forget

        async def _counting(user_id: str) -> None:
            calls.append(user_id)
            await real(user_id)

        monkeypatch.setattr(delete_rows_service, "forget_calendar_sync", _counting)
        await api.post(f"{ME}/account/delete/codes", headers=_bearer(token))
        proof = (await api.post(f"{ME}/account/delete/codes/verify", headers=_bearer(token), json={"code": "000000"})).json()["proof"]
        deleted = await api.post(f"{ME}/account/delete", headers=_bearer(token), json={"confirm": "DELETE", "proof": proof})
        assert (deleted.status_code, deleted.json()) == (200, {"deleted": True})
        assert calls == [user["id"]]
        assert await database.query("SELECT 1 FROM calendar_sync_connections WHERE user_id = $1", [user["id"]]) == []

        async def _failing(user_id: str) -> None:
            raise RuntimeError("calendar down")

        phone2 = "+14155550156"
        await _sign_up(api, phone2)
        token2 = (await api.post(f"{AUTH}/sign-in", json={"phone": phone2, "password": "a-long-pass-phrase-9"})).json()["session"]["token"]
        monkeypatch.setattr(delete_rows_service, "forget_calendar_sync", _failing)
        await api.post(f"{ME}/account/delete/codes", headers=_bearer(token2))
        proof2 = (await api.post(f"{ME}/account/delete/codes/verify", headers=_bearer(token2), json={"code": "000000"})).json()["proof"]
        failed = await api.post(f"{ME}/account/delete", headers=_bearer(token2), json={"confirm": "DELETE", "proof": proof2})
        assert (failed.status_code, failed.json()) == (200, {"deleted": True})
    finally:
        settings.override(None)


async def test_delete_refused_keeps_calendar_connections(api: httpx.AsyncClient, database: db.Db) -> None:
    from tests.busy_world import bulk

    settings.override(_fixture_env())
    try:
        coach = await world.coach("Hank Hold")
        lesson = await world.lesson(coach, kind="private", capacity=1, priceCents=9000, audience="adults", methods=["cash"])
        player = await world.player("Holly Hold")
        [mine] = await database.query("SELECT id FROM players WHERE user_id = $1", [player["userId"]])
        await bulk(
            database,
            "sessions",
            [
                {
                    "id": "ses_ref0",
                    "offering_id": lesson["offering"]["id"],
                    "provider_id": coach["providerId"],
                    "starts_at": "2026-11-20T10:00:00+00:00",
                    "ends_at": "2026-11-20T11:00:00+00:00",
                    "capacity": 1,
                    "price_cents": 9000,
                    "status": "scheduled",
                }
            ],
        )
        await bulk(
            database,
            "bookings",
            [
                {
                    "id": "bkn_ref0",
                    "session_id": "ses_ref0",
                    "offering_id": lesson["offering"]["id"],
                    "provider_id": coach["providerId"],
                    "player_id": mine["id"],
                    "player_name": "Holly Hold",
                    "booked_by_user_id": player["userId"],
                    "payment_rule": "pay_now",
                    "price_cents": 9000,
                    "status": "confirmed",
                    "payment_status": "charging",
                }
            ],
        )
        await database.query(
            "INSERT INTO calendar_sync_connections (user_id, provider, state, access_token, refresh_token)"
            " VALUES ($1, 'google', 'connected', 'bogus', 'bogus')",
            [player["userId"]],
        )
        phone = await on_the_phone(player)
        await api.post(f"{ME}/account/delete/codes", headers=phone)
        proof = (await api.post(f"{ME}/account/delete/codes/verify", headers=phone, json={"code": "000000"})).json()["proof"]
        refused = await api.post(f"{ME}/account/delete", headers=phone, json={"confirm": "DELETE", "proof": proof})
        assert refused.status_code == 409
        assert await database.query("SELECT 1 FROM calendar_sync_connections WHERE user_id = $1", [player["userId"]]) != []
    finally:
        settings.override(None)


async def test_delete_removes_calendars_when_provider_unreachable(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    from app.domains.calendar_sync.service import oauth as oauth_service

    settings.override(_fixture_env())
    try:
        phone = "+14155550157"
        await _sign_up(api, phone)
        [user] = await database.query("SELECT id FROM users WHERE phone = $1", [phone])
        await database.query(
            "INSERT INTO calendar_sync_connections (user_id, provider, state, access_token, refresh_token)"
            " VALUES ($1, 'google', 'connected', 'bogus', 'bogus')",
            [user["id"]],
        )

        async def _unreachable(provider, access, refresh) -> None:
            calls.append(provider)
            raise RuntimeError("provider down")

        calls: list = []
        monkeypatch.setattr(oauth_service, "revoke_saved", _unreachable)
        token = (await api.post(f"{AUTH}/sign-in", json={"phone": phone, "password": "a-long-pass-phrase-9"})).json()["session"]["token"]
        await api.post(f"{ME}/account/delete/codes", headers=_bearer(token))
        proof = (await api.post(f"{ME}/account/delete/codes/verify", headers=_bearer(token), json={"code": "000000"})).json()["proof"]
        deleted = await api.post(f"{ME}/account/delete", headers=_bearer(token), json={"confirm": "DELETE", "proof": proof})
        assert (deleted.status_code, deleted.json()) == (200, {"deleted": True})
        assert await database.query("SELECT 1 FROM calendar_sync_connections WHERE user_id = $1", [user["id"]]) == []
        assert calls == ["google"]
    finally:
        settings.override(None)
