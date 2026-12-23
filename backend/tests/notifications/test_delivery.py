import pytest

from app.core import db
from app.domains.notifications.service import dispatcher
from app.domains.notifications.service.dispatcher import deliver_invite_texts, deliver_pending
from app.domains.notifications.service.outbox import enqueue
from app.domains.notifications.service.phone_change_notices import deliver_phone_change_notices
from app.domains.notifications.service.preferences import write_preferences
from tests import world


def _sentinel(monkeypatch: pytest.MonkeyPatch) -> dict[str, list]:
    calls: dict[str, list] = {"email": [], "sms": [], "push": []}

    async def fake_email(email: dict) -> None:
        calls["email"].append(email)

    async def fake_sms(to: str, body: str) -> bool:
        calls["sms"].append((to, body))
        return True

    async def fake_push(push: dict) -> str:
        calls["push"].append(push)
        return "sent"

    monkeypatch.setattr(dispatcher, "send_email", fake_email)
    monkeypatch.setattr(dispatcher, "send_sms", fake_sms)
    monkeypatch.setattr(dispatcher, "send_push", fake_push)
    return calls


async def _row(database: db.Db, nid: str) -> dict:
    [row] = await database.query(
        'SELECT email_status AS "email", sms_status AS "sms", push_status AS "push", attempts, last_error AS "error",'
        ' next_attempt_at AS "next" FROM notifications WHERE id = $1',
        [nid],
    )
    return row


async def _notify(database: db.Db, user_id: str, key: str, **extra: object) -> str:
    nid = f"ntf_{key}"
    await database.query(
        "INSERT INTO notifications (id, user_id, kind, title, body, link, dedupe_key)"
        " VALUES ($1, $2, 'session.cancelled', 'Moved', 'See you at 6', '/s/1', $3)",
        [nid, user_id, f"dedupe-{key}"],
    )
    return nid


async def test_each_channel_sent_once_then_nothing_due(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.domains.devices.service.devices import register_device

    calls = _sentinel(monkeypatch)
    player = await world.player()
    await register_device(database, player["userId"], "ab" * 32, "sandbox")
    nid = await _notify(database, player["userId"], "once")
    assert await deliver_pending(database) == 1
    row = await _row(database, nid)
    assert (row["email"], row["sms"], row["push"]) == ("sent", "sent", "sent")
    assert len(calls["email"]) == 1 and len(calls["sms"]) == 1 and len(calls["push"]) == 1
    assert await deliver_pending(database) == 0
    assert len(calls["email"]) == 1 and len(calls["sms"]) == 1 and len(calls["push"]) == 1


async def test_provider_failure_retries_then_fails(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)

    async def boom(email: dict) -> None:
        raise RuntimeError("Resend 500: boom")

    monkeypatch.setattr(dispatcher, "send_email", boom)
    player = await world.player()
    nid = await _notify(database, player["userId"], "fail")
    await database.query("UPDATE notifications SET attempts = 4 WHERE id = $1", [nid])
    assert await deliver_pending(database) == 1
    row = await _row(database, nid)
    assert row["email"] == "failed"
    assert row["error"] == "Error: Resend 500: boom"
    assert await deliver_pending(database) == 0


async def test_quiet_hours_hold_push_only(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.core import clock
    from app.shared.time import zoned_parts

    calls = _sentinel(monkeypatch)
    player = await world.player()
    await database.query("UPDATE users SET timezone = 'America/New_York' WHERE id = $1", [player["userId"]])
    local = zoned_parts(clock.now(), "America/New_York")
    hour, minute = int(str(local["time"])[:2]), int(str(local["time"])[3:5])
    await write_preferences(
        database,
        player["userId"],
        {"quietHours": True, "quietFrom": f"{(hour - 1) % 24:02d}:{minute:02d}", "quietTo": f"{(hour + 1) % 24:02d}:{minute:02d}"},
    )
    await enqueue(database, {"userId": player["userId"], "kind": "session.cancelled", "title": "Moved", "body": "Late", "email": False, "sms": False})
    assert await deliver_pending(database) == 1
    [row] = await database.query('SELECT push_status AS "push", attempts FROM notifications WHERE user_id = $1', [player["userId"]])
    assert row["push"] == "pending"
    assert row["attempts"] == 0
    assert calls["push"] == []


async def test_opted_out_kind_skips_everything(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    player = await world.player()
    await write_preferences(database, player["userId"], {"messages": False})
    await enqueue(database, {"userId": player["userId"], "kind": "message.broadcast", "title": "Hi", "body": "All"})
    assert await deliver_pending(database) == 1
    [row] = await database.query('SELECT email_status AS "e", sms_status AS "s", push_status AS "p" FROM notifications WHERE user_id = $1', [player["userId"]])
    assert (row["e"], row["s"], row["p"]) == ("skipped", "skipped", "skipped")
    assert calls == {"email": [], "sms": [], "push": []}


async def test_non_sms_kind_skips_sms(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    player = await world.player()
    await enqueue(database, {"userId": player["userId"], "kind": "certification.expiring", "title": "Expiring", "body": "Soon"})
    assert await deliver_pending(database) == 1
    [row] = await database.query('SELECT email_status AS "e", sms_status AS "s" FROM notifications WHERE user_id = $1', [player["userId"]])
    assert (row["e"], row["s"]) == ("sent", "skipped")
    assert len(calls["email"]) == 1 and calls["sms"] == []


async def test_enqueue_dedupe_key_counts_once(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)
    player = await world.player()
    note = {"userId": player["userId"], "kind": "session.cancelled", "title": "Moved", "body": "Late", "dedupeKey": "same-key"}
    await enqueue(database, note)
    await enqueue(database, note)
    [row] = await database.query("SELECT count(*)::int AS n FROM notifications WHERE dedupe_key = 'same-key'")
    assert row["n"] == 1
    assert await deliver_pending(database) == 1
    assert await deliver_pending(database) == 0


async def test_invite_text_sent_once_then_gone(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)
    teacher = await world.coach()
    await database.query("INSERT INTO invite_texts (provider_id, phone) VALUES ($1, '+14155550100')", [teacher["providerId"]])
    await database.query(
        "INSERT INTO invite_text_queue (provider_id, phone, body, prev_texted_at) VALUES ($1, '+14155550100', 'Join us', now() - interval '1 day')",
        [teacher["providerId"]],
    )
    assert await deliver_invite_texts(database) == 1
    [row] = await database.query("SELECT count(*)::int AS n FROM invite_text_queue WHERE provider_id = $1", [teacher["providerId"]])
    assert row["n"] == 0
    assert await deliver_invite_texts(database) == 0


async def test_invite_text_error_retries_with_backoff(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)

    async def boom(to: str, body: str) -> bool:
        raise RuntimeError("Twilio 503: down")

    monkeypatch.setattr(dispatcher, "send_sms", boom)
    teacher = await world.coach()
    await database.query("INSERT INTO invite_text_queue (provider_id, phone, body) VALUES ($1, '+14155550101', 'Join us')", [teacher["providerId"]])
    assert await deliver_invite_texts(database) == 1
    [row] = await database.query("SELECT attempts, last_error AS error FROM invite_text_queue WHERE provider_id = $1", [teacher["providerId"]])
    assert (row["attempts"], row["error"]) == (1, "Error: Twilio 503: down")


async def test_phone_change_notice_sent_and_redacted(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)
    player = await world.player()
    await database.query(
        "INSERT INTO phone_change_notices (id, user_id, prev_phone, prev_email, new_phone_last4) VALUES ('n1', $1, '+14155550000', 'old@example.com', '0000')",
        [player["userId"]],
    )
    assert await deliver_phone_change_notices(database) == 1
    [row] = await database.query("SELECT sms_status AS s, email_status AS e, prev_phone AS p, prev_email AS m FROM phone_change_notices WHERE id = 'n1'")
    assert (row["s"], row["e"], row["p"], row["m"]) == ("sent", "sent", "redacted", None)
    assert await deliver_phone_change_notices(database) == 0


async def test_phone_change_notice_without_email_skips_email(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)
    player = await world.player()
    await database.query(
        "INSERT INTO phone_change_notices (id, user_id, prev_phone, prev_email, new_phone_last4) VALUES ('n2', $1, '+14155550001', NULL, '0001')",
        [player["userId"]],
    )
    assert await deliver_phone_change_notices(database) == 1
    [row] = await database.query("SELECT sms_status AS s, email_status AS e FROM phone_change_notices WHERE id = 'n2'")
    assert (row["s"], row["e"]) == ("sent", "skipped")
