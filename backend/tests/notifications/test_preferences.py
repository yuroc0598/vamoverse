from datetime import UTC, datetime

import pytest

from app.core import clock, db
from app.domains.devices.service.devices import register_device
from app.domains.notifications.service import dispatcher
from app.domains.notifications.service.dispatcher import deliver_pending
from app.domains.notifications.service.outbox import enqueue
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


async def _statuses(database: db.Db, user_id: str) -> list:
    return await database.query(
        "SELECT kind, email_status AS email, sms_status AS sms, push_status AS push FROM notifications WHERE user_id = $1 ORDER BY kind",
        [user_id],
    )


async def test_never_saved_delivers_everything(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    person = await world.player()
    await register_device(database, person["userId"], "ab" * 32, "sandbox")
    await enqueue(database, {"userId": person["userId"], "kind": "message.new", "title": "Hi", "body": "x"})
    await enqueue(database, {"userId": person["userId"], "kind": "session.cancelled", "title": "Rain", "body": "x"})
    assert await deliver_pending(database) == 2
    assert [(r["kind"], r["email"], r["push"]) for r in await _statuses(database, person["userId"])] == [
        ("message.new", "sent", "sent"),
        ("session.cancelled", "sent", "sent"),
    ]
    assert len(calls["email"]) == 2
    assert len(calls["push"]) == 2


async def test_category_off_skips_all_channels_row_stays(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    person = await world.player()
    await register_device(database, person["userId"], "ab" * 32, "sandbox")
    await write_preferences(database, person["userId"], {"messages": False, "payments": False})
    await enqueue(database, {"userId": person["userId"], "kind": "message.new", "title": "Hi", "body": "x"})
    await enqueue(database, {"userId": person["userId"], "kind": "payment.reminder", "title": "Pay", "body": "x"})
    await enqueue(database, {"userId": person["userId"], "kind": "booking.confirmed", "title": "Booked", "body": "x"})
    await deliver_pending(database)
    assert [(r["kind"], r["email"], r["sms"], r["push"]) for r in await _statuses(database, person["userId"])] == [
        ("booking.confirmed", "sent", "skipped", "sent"),
        ("message.new", "skipped", "skipped", "skipped"),
        ("payment.reminder", "skipped", "skipped", "skipped"),
    ]
    assert len(calls["email"]) == 1
    assert calls["sms"] == []
    assert len(calls["push"]) == 1


async def test_each_category_alone_uncontrolled_kind_delivered(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    person = await world.player()
    await write_preferences(
        database,
        person["userId"],
        {"messages": False, "groupUpdates": False, "bookings": False, "payments": False, "invites": False, "reminder24h": False, "reminder2h": False},
    )
    for kind in ["group.added", "booking.invited", "session.moved", "connection.request", "reminder.2h", "certification.expiring"]:
        await enqueue(database, {"userId": person["userId"], "kind": kind, "title": kind, "body": "x"})
    await deliver_pending(database)
    assert [(r["kind"], r["email"]) for r in await _statuses(database, person["userId"])] == [
        ("booking.invited", "skipped"),
        ("certification.expiring", "sent"),
        ("connection.request", "skipped"),
        ("group.added", "skipped"),
        ("reminder.2h", "skipped"),
        ("session.moved", "skipped"),
    ]
    assert len(calls["email"]) == 1


async def test_reminders_turn_off_separately(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    person = await world.player()
    await write_preferences(database, person["userId"], {"reminder24h": False})
    await enqueue(database, {"userId": person["userId"], "kind": "reminder.24h", "title": "Tomorrow", "body": "x"})
    await enqueue(database, {"userId": person["userId"], "kind": "reminder.2h", "title": "Soon", "body": "x"})
    await deliver_pending(database)
    assert [(r["kind"], r["email"]) for r in await _statuses(database, person["userId"])] == [("reminder.24h", "skipped"), ("reminder.2h", "sent")]
    assert len(calls["email"]) == 1


async def test_outside_window_and_off_sends_push(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    person = await world.player()
    await database.query("UPDATE users SET timezone = 'America/Los_Angeles' WHERE id = $1", [person["userId"]])
    await register_device(database, person["userId"], "ab" * 32, "sandbox")
    clock.pin(datetime(2026, 12, 8, 7, 30, tzinfo=UTC))
    try:
        await enqueue(database, {"userId": person["userId"], "kind": "message.new", "title": "a", "body": "x"})
        await deliver_pending(database)
        assert len(calls["push"]) == 1
        await write_preferences(database, person["userId"], {"quietHours": True, "quietFrom": "22:00", "quietTo": "07:00"})
        clock.pin(datetime(2026, 12, 8, 20, 0, tzinfo=UTC))
        await enqueue(database, {"userId": person["userId"], "kind": "message.new", "title": "b", "body": "x"})
        await deliver_pending(database)
        assert len(calls["push"]) == 2
    finally:
        clock.pin(None)


async def test_quiet_uses_account_timezone(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    west = await world.player()
    east = await world.player()
    await database.query("UPDATE users SET timezone = 'America/Los_Angeles' WHERE id = $1", [west["userId"]])
    await database.query("UPDATE users SET timezone = 'Asia/Tokyo' WHERE id = $1", [east["userId"]])
    await register_device(database, west["userId"], "aa" * 32, "sandbox")
    await register_device(database, east["userId"], "bb" * 32, "sandbox")
    await write_preferences(database, west["userId"], {"quietHours": True, "quietFrom": "22:00", "quietTo": "07:00"})
    await write_preferences(database, east["userId"], {"quietHours": True, "quietFrom": "22:00", "quietTo": "07:00"})
    clock.pin(datetime(2026, 12, 8, 16, 0, tzinfo=UTC))
    try:
        await enqueue(database, {"userId": west["userId"], "kind": "message.new", "title": "a", "body": "x"})
        await enqueue(database, {"userId": east["userId"], "kind": "message.new", "title": "b", "body": "x"})
        await deliver_pending(database)
        west_rows = await _statuses(database, west["userId"])
        east_rows = await _statuses(database, east["userId"])
        assert west_rows[0]["push"] == "sent"
        assert east_rows[0]["push"] == "pending"
        assert len(calls["push"]) == 1
    finally:
        clock.pin(None)


async def test_turned_off_not_parked_in_quiet(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    person = await world.player()
    await database.query("UPDATE users SET timezone = 'America/Los_Angeles' WHERE id = $1", [person["userId"]])
    await register_device(database, person["userId"], "ab" * 32, "sandbox")
    await write_preferences(database, person["userId"], {"messages": False, "quietHours": True, "quietFrom": "22:00", "quietTo": "07:00"})
    clock.pin(datetime(2026, 12, 8, 7, 30, tzinfo=UTC))
    try:
        await enqueue(database, {"userId": person["userId"], "kind": "message.new", "title": "a", "body": "x"})
        await deliver_pending(database)
        [row] = await _statuses(database, person["userId"])
        assert (row["email"], row["sms"], row["push"]) == ("skipped", "skipped", "skipped")
        assert calls["push"] == []
    finally:
        clock.pin(None)
