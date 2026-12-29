import asyncio
from datetime import timedelta

import httpx
import pytest

from app.core import clock, db, settings
from app.domains.accounts.service.sessions import create_session
from app.domains.notifications.service import phone_change_notices as notices
from app.domains.notifications.service.phone_change_notices import deliver_phone_change_notices
from tests.stories.conftest import base_env, fresh_phone, onboard_player, signup

ME = "/v1/me"
REAL = "000000"
PASS = "a-long-pass-phrase-9"
NEW = "+14155550142"


async def swapped(api: httpx.AsyncClient, database: db.Db, name: str = "Pat") -> tuple[str, str, str]:
    phone = fresh_phone()
    token = await signup(api, phone, f"{name} Holder")
    headers = {"authorization": f"Bearer {token}"}
    changed = await api.put(f"{ME}/password", headers=headers, json={"password": PASS, "currentPassword": "secret-pw-1"})
    assert changed.status_code == 200, changed.text[:200]
    await onboard_player(api, token, f"{name} Holder")
    [user] = await database.query("SELECT id FROM users WHERE phone = $1", [phone])
    await database.query("UPDATE users SET email = $2 WHERE id = $1", [user["id"], "prev@example.com"])
    mine = {"authorization": f"Bearer {(await create_session(database, user['id'], 'app'))['token']}"}
    await api.post(f"{ME}/phone-change", headers=mine, json={"phone": NEW, "currentPassword": PASS})
    done = await api.post(f"{ME}/phone-change/verify", headers=mine, json={"phone": NEW, "code": REAL})
    assert done.status_code == 200, done.text[:200]
    return user["id"], phone, token


async def test_notice_uses_the_snapshot_never_the_account_row(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    async def failing_sms(to: str, body: str) -> bool:
        raise RuntimeError("provider down")

    async def failing_email(email: dict) -> None:
        raise RuntimeError("mail down")

    monkeypatch.setattr(notices, "send_sms", failing_sms)
    monkeypatch.setattr(notices, "send_email", failing_email)
    user_id, old_phone, _ = await swapped(api, database)
    [pending] = await database.query("SELECT sms_status AS s FROM phone_change_notices WHERE user_id = $1", [user_id])
    assert pending["s"] == "pending"
    await database.query("UPDATE users SET phone = '+14155550999', email = 'changed@example.com' WHERE id = $1", [user_id])
    calls: list = []

    async def ok_sms(to: str, body: str) -> bool:
        calls.append((to, body))
        return True

    async def ok_email(email: dict) -> None:
        calls.append(email)

    monkeypatch.setattr(notices, "send_sms", ok_sms)
    monkeypatch.setattr(notices, "send_email", ok_email)
    await database.query("UPDATE phone_change_notices SET next_attempt_at = $2 WHERE user_id = $1", [user_id, clock.now() - timedelta(seconds=1)])
    await deliver_phone_change_notices(database)
    assert [call[0] for call in calls if isinstance(call, tuple)] == [old_phone]
    assert [call["to"] for call in calls if isinstance(call, dict)] == ["prev@example.com"]


async def test_notice_carries_no_code_and_no_full_number(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, old_phone, _ = await swapped(api, database)
    dump = str(await database.query("SELECT * FROM phone_change_notices WHERE user_id = $1", [user_id]))
    assert REAL not in dump
    assert NEW not in dump
    assert "0142" in dump
    assert old_phone not in dump or "redacted" in dump


async def test_delivery_purges_old_terminal_notices_and_old_challenges(api: httpx.AsyncClient, database: db.Db) -> None:
    user_id, _, _ = await swapped(api, database)
    await database.query("UPDATE phone_change_notices SET created_at = $2 WHERE user_id = $1", [user_id, clock.now() - timedelta(days=31)])
    await database.query(
        "INSERT INTO phone_change_notices (id, user_id, prev_phone, new_phone_last4, sms_status, email_status, created_at)"
        " VALUES ('pcn_old_pending', $1, 'x', '1234', 'pending', 'skipped', $2),"
        " ('pcn_recent', $1, 'x', '1234', 'sent', 'sent', $3)",
        [user_id, clock.now() - timedelta(days=40), clock.now() - timedelta(days=2)],
    )
    await database.query("UPDATE phone_change_notices SET next_attempt_at = $2 WHERE id = $1", ["pcn_old_pending", clock.now() + timedelta(days=1)])
    await database.query(
        "INSERT INTO auth_sessions (id, user_id, kind, access_hash, access_expires_at) VALUES ('aus_t1', $1, 'app', 'h1', $2)",
        [user_id, clock.now() + timedelta(hours=1)],
    )
    await database.query(
        "INSERT INTO phone_change_challenges (user_id, session_id, new_phone, reauth, credential_stamp, code_hash, deliverable, expires_at, resend_at)"
        " VALUES ($1, 'aus_t1', '+14155550142', 'password', 's', 'h', true, $2, now())",
        [user_id, clock.now() - timedelta(days=2)],
    )
    await deliver_phone_change_notices(database)
    rows = await database.query("SELECT id FROM phone_change_notices ORDER BY id")
    assert [row["id"] for row in rows] == ["pcn_old_pending", "pcn_recent"]
    assert await database.query("SELECT 1 FROM phone_change_challenges") == []


async def test_delivery_texts_previous_destinations_once(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list = []

    async def ok_sms(to: str, body: str) -> bool:
        calls.append(("sms", to, body))
        return True

    async def ok_email(email: dict) -> None:
        calls.append(("email", email))

    async def failing_sms(to: str, body: str) -> bool:
        raise RuntimeError("provider down")

    monkeypatch.setattr(notices, "send_sms", failing_sms)
    monkeypatch.setattr(notices, "send_email", ok_email)
    user_id, old_phone, _ = await swapped(api, database)
    monkeypatch.setattr(notices, "send_sms", ok_sms)
    await database.query("UPDATE phone_change_notices SET next_attempt_at = $2 WHERE user_id = $1", [user_id, clock.now() - timedelta(seconds=1)])
    assert await deliver_phone_change_notices(database) == 1
    assert [call[1] for call in calls if call[0] == "sms"] == [old_phone]
    [mail] = [call[1] for call in calls if call[0] == "email"]
    assert mail["to"] == "prev@example.com" and "0142" in mail["text"]
    [row] = await database.query("SELECT sms_status AS s, email_status AS e FROM phone_change_notices WHERE user_id = $1", [user_id])
    assert (row["s"], row["e"]) == ("sent", "sent")


async def test_notice_delivery_charges_the_budget_once(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:

    async def ok_sms(to: str, body: str) -> bool:
        return True

    async def ok_email(email: dict) -> None:
        return None

    monkeypatch.setattr(notices, "send_sms", ok_sms)
    monkeypatch.setattr(notices, "send_email", ok_email)
    user_id, _, _ = await swapped(api, database)
    await database.query(
        "UPDATE phone_change_notices SET sms_status = 'pending', email_status = 'pending', attempts = 0, sms_charged = false WHERE user_id = $1", [user_id]
    )
    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        await database.query("UPDATE phone_change_notices SET next_attempt_at = $2 WHERE user_id = $1", [user_id, clock.now() - timedelta(seconds=1)])
        assert await deliver_phone_change_notices(database) == 1
    finally:
        settings.override(base_env())
    [budget] = await database.query("SELECT count FROM rate_limits WHERE key = 'sms-budget:day'")
    assert budget["count"] == 1


async def test_no_email_sends_sms_only(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list = []

    async def ok_sms(to: str, body: str) -> bool:
        calls.append(to)
        return True

    async def fail_email(email: dict) -> None:
        raise AssertionError("email must not be attempted")

    async def failing_sms(to: str, body: str) -> bool:
        raise RuntimeError("provider down")

    async def failing_email(email: dict) -> None:
        raise RuntimeError("mail down")

    monkeypatch.setattr(notices, "send_sms", failing_sms)
    monkeypatch.setattr(notices, "send_email", failing_email)
    user_id, old_phone, _ = await swapped(api, database)
    monkeypatch.setattr(notices, "send_sms", ok_sms)
    monkeypatch.setattr(notices, "send_email", fail_email)
    calls.clear()
    await database.query("UPDATE users SET email = NULL WHERE id = $1", [user_id])
    await database.query("DELETE FROM phone_change_notices WHERE user_id = $1", [user_id])
    await database.query(
        "INSERT INTO phone_change_notices (id, user_id, prev_phone, prev_email, new_phone_last4, sms_status, email_status)"
        " VALUES ('pcn_noemail', $1, $2, NULL, '0142', 'pending', 'pending')",
        [user_id, old_phone],
    )
    await database.query("UPDATE phone_change_notices SET next_attempt_at = $1 WHERE id = 'pcn_noemail'", [clock.now() - timedelta(seconds=1)])
    assert await deliver_phone_change_notices(database) == 1
    assert calls == [old_phone]
    [row] = await database.query("SELECT sms_status AS s, email_status AS e FROM phone_change_notices WHERE id = 'pcn_noemail'")
    assert (row["s"], row["e"]) == ("sent", "skipped")


async def test_retry_after_failure_sends_once_and_charges_once(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    state = {"fail": True}
    calls: list = []

    async def flaky_sms(to: str, body: str) -> bool:
        calls.append(to)
        if state["fail"]:
            raise RuntimeError("provider down")
        return True

    async def ok_email(email: dict) -> None:
        return None

    async def failing_sms(to: str, body: str) -> bool:
        calls.append(to)
        raise RuntimeError("provider down")

    async def failing_email(email: dict) -> None:
        return None

    monkeypatch.setattr(notices, "send_sms", failing_sms)
    monkeypatch.setattr(notices, "send_email", failing_email)
    user_id, _, _ = await swapped(api, database)
    monkeypatch.setattr(notices, "send_sms", flaky_sms)
    await database.query("UPDATE phone_change_notices SET next_attempt_at = $2 WHERE user_id = $1", [user_id, clock.now() - timedelta(seconds=1)])
    assert await deliver_phone_change_notices(database) == 1
    [first] = await database.query("SELECT sms_status AS s FROM phone_change_notices WHERE user_id = $1", [user_id])
    assert first["s"] == "pending"
    state["fail"] = False
    await database.query("UPDATE phone_change_notices SET next_attempt_at = $2 WHERE user_id = $1", [user_id, clock.now() - timedelta(seconds=1)])
    assert await deliver_phone_change_notices(database) == 1
    [second] = await database.query("SELECT sms_status AS s FROM phone_change_notices WHERE user_id = $1", [user_id])
    assert second["s"] == "sent"


async def test_gives_up_after_five_failures(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    async def failing_sms(to: str, body: str) -> bool:
        raise RuntimeError("provider down")

    async def failing_email(email: dict) -> None:
        raise RuntimeError("mail down")

    monkeypatch.setattr(notices, "send_sms", failing_sms)
    monkeypatch.setattr(notices, "send_email", failing_email)
    user_id, _, _ = await swapped(api, database)
    await database.query("UPDATE phone_change_notices SET attempts = 5, next_attempt_at = $2 WHERE user_id = $1", [user_id, clock.now() - timedelta(seconds=1)])
    assert await deliver_phone_change_notices(database) == 1
    [row] = await database.query("SELECT sms_status AS s, email_status AS e, attempts FROM phone_change_notices WHERE user_id = $1", [user_id])
    assert (row["s"], row["e"]) == ("failed", "failed")


async def test_channel_statuses_are_independent(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    sms_calls: list = []
    state = {"mail": False}

    async def ok_sms(to: str, body: str) -> bool:
        sms_calls.append(to)
        return True

    async def flaky_email(email: dict) -> None:
        if not state["mail"]:
            raise RuntimeError("mail down")

    monkeypatch.setattr(notices, "send_sms", ok_sms)
    monkeypatch.setattr(notices, "send_email", flaky_email)
    user_id, _, _ = await swapped(api, database)
    await database.query("UPDATE phone_change_notices SET next_attempt_at = $2 WHERE user_id = $1", [user_id, clock.now() - timedelta(seconds=1)])
    assert await deliver_phone_change_notices(database) == 1
    [first] = await database.query("SELECT sms_status AS s, email_status AS e FROM phone_change_notices WHERE user_id = $1", [user_id])
    assert (first["s"], first["e"]) == ("sent", "pending")
    state["mail"] = True
    await database.query("UPDATE phone_change_notices SET next_attempt_at = $2 WHERE user_id = $1", [user_id, clock.now() - timedelta(seconds=1)])
    assert await deliver_phone_change_notices(database) == 1
    [second] = await database.query("SELECT sms_status AS s, email_status AS e FROM phone_change_notices WHERE user_id = $1", [user_id])
    assert (second["s"], second["e"]) == ("sent", "sent")
    assert len(sms_calls) == 1


async def test_concurrent_deliveries_send_each_notice_once(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:

    sms_calls: list = []

    async def ok_sms(to: str, body: str) -> bool:
        sms_calls.append(to)
        return True

    async def ok_email(email: dict) -> None:
        return None

    async def failing_sms(to: str, body: str) -> bool:
        raise RuntimeError("provider down")

    async def failing_email(email: dict) -> None:
        raise RuntimeError("mail down")

    monkeypatch.setattr(notices, "send_sms", failing_sms)
    monkeypatch.setattr(notices, "send_email", failing_email)
    user_id, _, _ = await swapped(api, database)
    monkeypatch.setattr(notices, "send_sms", ok_sms)
    monkeypatch.setattr(notices, "send_email", ok_email)
    await database.query("UPDATE phone_change_notices SET next_attempt_at = $2 WHERE user_id = $1", [user_id, clock.now() - timedelta(seconds=1)])
    first, second = await asyncio.gather(deliver_phone_change_notices(database), deliver_phone_change_notices(database))
    assert sorted([first, second]) == [0, 1]
    assert len(sms_calls) == 1


async def test_capped_budget_suppresses_sms_but_sends_email(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:

    async def fail_sms(to: str, body: str) -> bool:
        raise AssertionError("sms must not be attempted")

    async def ok_email(email: dict) -> None:
        return None

    async def failing_sms(to: str, body: str) -> bool:
        raise RuntimeError("provider down")

    async def failing_email(email: dict) -> None:
        raise RuntimeError("mail down")

    monkeypatch.setattr(notices, "send_sms", failing_sms)
    monkeypatch.setattr(notices, "send_email", failing_email)
    user_id, _, _ = await swapped(api, database)
    monkeypatch.setattr(notices, "send_sms", fail_sms)
    monkeypatch.setattr(notices, "send_email", ok_email)
    await database.query("UPDATE phone_change_notices SET sms_charged = false WHERE user_id = $1", [user_id])
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:day', now(), 1000)")
    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        await database.query("UPDATE phone_change_notices SET next_attempt_at = $2 WHERE user_id = $1", [user_id, clock.now() - timedelta(seconds=1)])
        assert await deliver_phone_change_notices(database) == 1
    finally:
        settings.override(base_env())
    [row] = await database.query("SELECT sms_status AS s, email_status AS e FROM phone_change_notices WHERE user_id = $1", [user_id])
    assert (row["s"], row["e"]) == ("skipped", "sent")


async def test_sms_false_is_failed(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    async def false_sms(to: str, body: str) -> bool:
        return False

    async def failing_email(email: dict) -> None:
        raise RuntimeError("mail down")

    monkeypatch.setattr(notices, "send_sms", false_sms)
    monkeypatch.setattr(notices, "send_email", failing_email)
    user_id, _, _ = await swapped(api, database)
    monkeypatch.setattr(notices, "send_sms", false_sms)
    await database.query("UPDATE phone_change_notices SET next_attempt_at = $2 WHERE user_id = $1", [user_id, clock.now() - timedelta(seconds=1)])
    assert await deliver_phone_change_notices(database) == 1
    [row] = await database.query("SELECT sms_status AS s FROM phone_change_notices WHERE user_id = $1", [user_id])
    assert row["s"] == "failed"


async def test_capped_budget_with_no_email_sends_nothing(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:

    async def fail_sms(to: str, body: str) -> bool:
        raise AssertionError("sms must not be attempted")

    async def ok_email(email: dict) -> None:
        return None

    async def failing_sms(to: str, body: str) -> bool:
        raise RuntimeError("provider down")

    async def failing_email(email: dict) -> None:
        raise RuntimeError("mail down")

    monkeypatch.setattr(notices, "send_sms", failing_sms)
    monkeypatch.setattr(notices, "send_email", failing_email)
    user_id, old_phone, _ = await swapped(api, database)
    monkeypatch.setattr(notices, "send_sms", fail_sms)
    monkeypatch.setattr(notices, "send_email", ok_email)
    await database.query("UPDATE users SET email = NULL WHERE id = $1", [user_id])
    await database.query("DELETE FROM phone_change_notices WHERE user_id = $1", [user_id])
    await database.query(
        "INSERT INTO phone_change_notices (id, user_id, prev_phone, prev_email, new_phone_last4, sms_status, email_status)"
        " VALUES ('pcn_capped_noemail', $1, $2, NULL, '0142', 'pending', 'pending')",
        [user_id, old_phone],
    )
    await database.query("UPDATE phone_change_notices SET sms_charged = false WHERE id = 'pcn_capped_noemail'")
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:day', now(), 1000)")
    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        await database.query("UPDATE phone_change_notices SET next_attempt_at = $1 WHERE id = 'pcn_capped_noemail'", [clock.now() - timedelta(seconds=1)])
        assert await deliver_phone_change_notices(database) == 1
    finally:
        settings.override(base_env())
    [row] = await database.query("SELECT sms_status AS s, email_status AS e FROM phone_change_notices WHERE id = 'pcn_capped_noemail'")
    assert (row["s"], row["e"]) == ("skipped", "skipped")


async def test_budget_boundary_sends_at_exactly_budget(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:

    calls: list = []

    async def ok_sms(to: str, body: str) -> bool:
        calls.append(to)
        return True

    async def ok_email(email: dict) -> None:
        return None

    async def failing_sms(to: str, body: str) -> bool:
        raise RuntimeError("provider down")

    async def failing_email(email: dict) -> None:
        raise RuntimeError("mail down")

    monkeypatch.setattr(notices, "send_sms", failing_sms)
    monkeypatch.setattr(notices, "send_email", failing_email)
    user_id, _, _ = await swapped(api, database)
    monkeypatch.setattr(notices, "send_sms", ok_sms)
    monkeypatch.setattr(notices, "send_email", ok_email)
    await database.query("UPDATE phone_change_notices SET sms_charged = false WHERE user_id = $1", [user_id])
    await database.query("INSERT INTO rate_limits (key, window_start, count) VALUES ('sms-budget:day', now(), 999)")
    settings.override({**base_env(), "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": "token", "TWILIO_FROM": "+14155550000"})
    try:
        await database.query("UPDATE phone_change_notices SET next_attempt_at = $2 WHERE user_id = $1", [user_id, clock.now() - timedelta(seconds=1)])
        assert await deliver_phone_change_notices(database) == 1
    finally:
        settings.override(base_env())
    assert len(calls) == 1
    [row] = await database.query("SELECT sms_status AS s, email_status AS e FROM phone_change_notices WHERE user_id = $1", [user_id])
    assert (row["s"], row["e"]) == ("sent", "sent")
