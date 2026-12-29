from datetime import datetime
from zoneinfo import ZoneInfo

import httpx
import pytest

from app.core import clock, db
from app.domains.devices.service.devices import register_device
from app.domains.notifications.service import dispatcher
from app.domains.notifications.service.dispatcher import deliver_pending
from app.domains.notifications.service.outbox import enqueue
from app.domains.notifications.service.reminders import enqueue_reminders
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed

NIGHT = {"quietHours": True, "quietFrom": "22:00", "quietTo": "07:00"}
LA = "America/Los_Angeles"


def _at(day: str, clock_time: str) -> str:
    la = ZoneInfo("America/Los_Angeles")
    moment = datetime.strptime(f"{day} {clock_time}", "%Y-%m-%d %H:%M:%S").replace(tzinfo=la)
    return moment.astimezone(ZoneInfo("UTC")).strftime("%Y-%m-%dT%H:%M:%S.000Z")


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


def _pin(iso: str) -> datetime:
    moment = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    clock.pin(moment)
    return moment


async def _state(database: db.Db, user_id: str) -> list:
    return await database.query(
        "SELECT kind, email_status AS email, sms_status AS sms, push_status AS push, attempts,"
        " next_attempt_at AS next FROM notifications WHERE user_id = $1 ORDER BY kind",
        [user_id],
    )


async def _solo(database: db.Db, user_id: str) -> None:
    await database.query("UPDATE notifications SET next_attempt_at = now() + interval '1 day' WHERE user_id != $1 AND push_status = 'pending'", [user_id])


async def _due(database: db.Db, user_id: str) -> None:
    await database.query("UPDATE notifications SET next_attempt_at = now() - interval '1 minute' WHERE user_id = $1", [user_id])


async def _lesson(api: httpx.AsyncClient, database: db.Db, start: str) -> dict:
    teacher, _ = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    session_id = await people.series(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo"], audience="all")
    session = {"id": session_id}
    person, _ = await people.player("Maya Chen")
    made = await people.book(api, person, session["id"], method="venmo")
    booking_id = made["booking"]["id"]
    await database.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [booking_id])
    await database.query("UPDATE sessions SET starts_at = $2, ends_at = $2::timestamptz + interval '1 hour' WHERE id = $1", [session["id"], start])
    await database.query("UPDATE users SET timezone = $2 WHERE id = $1", [person["userId"], LA])
    await register_device(database, person["userId"], "ab" * 32, "sandbox")
    await database.query("DELETE FROM notifications")
    return {"person": person, "booking_id": booking_id, "session": session["id"]}


async def _remind(database: db.Db, user_id: str, booking_id: str, kind: str, created: str, key: str | None = None) -> None:
    await enqueue(
        database,
        {
            "userId": user_id,
            "kind": kind,
            "title": "Soon: Clinic",
            "body": "Maya",
            "dedupeKey": key or f"{'reminder2h' if kind == 'reminder.2h' else 'reminder24h'}:{booking_id}",
        },
    )
    await database.query("UPDATE notifications SET created_at = $2 WHERE user_id = $1", [user_id, created])


async def test_enqueue_writes_booking_reference_and_current_start(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    day = world.in_days(2)
    calls = _sentinel(monkeypatch)
    lesson = await _lesson(api, database, _at(day, "01:00:00"))
    await database.query(
        "UPDATE sessions SET starts_at = now() + interval '90 minutes', ends_at = now() + interval '150 minutes' WHERE id = $1",
        [lesson["session"]],
    )
    assert await enqueue_reminders(database) > 0
    [srow] = await database.query("SELECT starts_at AS s FROM sessions WHERE id = $1", [lesson["session"]])
    [nrow] = await database.query("SELECT dedupe_key AS k FROM notifications WHERE user_id = $1", [lesson["person"]["userId"]])
    stamp = nrow["k"].split(f"reminder2h:{lesson['booking_id']}:")[1]
    assert datetime.fromisoformat(stamp.replace("Z", "+00:00")) == srow["s"]
    calls["email"].clear()
    calls["sms"].clear()
    calls["push"].clear()
    await _solo(database, lesson["person"]["userId"])
    await deliver_pending(database)
    [row] = await _state(database, lesson["person"]["userId"])
    assert (row["kind"], row["push"], row["email"]) == ("reminder.2h", "sent", "sent")
    assert len(calls["push"]) == 1
    assert len(calls["email"]) == 1


async def test_moved_lesson_gets_fresh_reminder_on_rerun(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await people.coach()
    await database.query("UPDATE providers SET cancel_window_hours = 1 WHERE id = $1", [teacher["providerId"]])
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    a_id = await people.series(teacher, title="Clinic", kind="private", capacity=1, priceCents=6000, methods=["venmo"], audience="all")
    b_id = await people.series(teacher, title="Clinic", kind="private", capacity=1, priceCents=6000, methods=["venmo"], audience="all")
    await database.query("UPDATE sessions SET starts_at = now() + interval '20 hours', ends_at = now() + interval '21 hours' WHERE id = $1", [a_id])
    await database.query("UPDATE sessions SET starts_at = now() + interval '23 hours', ends_at = now() + interval '24 hours' WHERE id = $1", [b_id])
    await database.query("UPDATE sessions SET offering_id = (SELECT offering_id FROM sessions WHERE id = $1) WHERE id = $2", [a_id, b_id])
    a, b = {"id": a_id}, {"id": b_id}
    person, headers = await people.player("Maya Chen")
    made = await people.book(api, person, a["id"], method="venmo")
    booking_id = made["booking"]["id"]
    await database.query("DELETE FROM notifications WHERE user_id = $1", [person["userId"]])
    await database.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [booking_id])
    assert await enqueue_reminders(database) >= 1
    first_keys = await database.query(
        "SELECT dedupe_key AS k FROM notifications WHERE user_id = $1 AND dedupe_key LIKE $2", [person["userId"], f"reminder24h:{booking_id}:%"]
    )
    assert len(first_keys) == 1
    assert first_keys[0]["k"].startswith(f"reminder24h:{booking_id}:")
    moved = await api.post(f"/v1/bookings/{booking_id}/move", headers=keyed(headers), json={"sessionId": b["id"]})
    assert moved.status_code == 200, moved.text[:200]
    assert await enqueue_reminders(database) == 1
    keys = await database.query(
        "SELECT dedupe_key AS k FROM notifications WHERE user_id = $1 AND kind = 'reminder.24h' ORDER BY created_at", [person["userId"]]
    )
    assert len(keys) == 2
    assert keys[1]["k"].startswith(f"reminder24h:{booking_id}:")
    assert keys[1]["k"] != keys[0]["k"]


async def test_sent_before_start_skipped_from_start(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    day = world.in_days(2)
    calls = _sentinel(monkeypatch)
    lesson = await _lesson(api, database, _at(day, "07:00:00"))
    viewer = keyed(await on_the_phone(lesson["person"]))
    await _remind(database, lesson["person"]["userId"], lesson["booking_id"], "reminder.2h", _at(day, "05:30:00"))
    calls["email"].clear()
    calls["sms"].clear()
    calls["push"].clear()
    _pin(_at(day, "06:59:59"))
    try:
        await _solo(database, lesson["person"]["userId"])
        await deliver_pending(database)
        [row] = await _state(database, lesson["person"]["userId"])
        assert (row["push"], row["email"], row["sms"]) == ("sent", "sent", "sent")
        assert len(calls["push"]) == 1
        await database.query("UPDATE notifications SET push_status = 'pending' WHERE user_id = $1", [lesson["person"]["userId"]])
        await _due(database, lesson["person"]["userId"])
        _pin(_at(day, "07:00:00"))
        await _solo(database, lesson["person"]["userId"])
        await deliver_pending(database)
        [late] = await _state(database, lesson["person"]["userId"])
        assert (late["push"], late["email"], late["sms"]) == ("skipped", "sent", "sent")
        assert len(calls["push"]) == 1
        assert len(calls["email"]) == 1
        assert len(calls["sms"]) == 1
        listed = await api.get("/v1/notifications?limit=10", headers=viewer, timeout=120.0)
        assert listed.status_code == 200, listed.text[:200]
        assert len(listed.json()["items"]) == 1
    finally:
        clock.pin(None)


async def test_held_to_quiet_end_or_skipped_past_start(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    day = world.in_days(2)
    calls = _sentinel(monkeypatch)
    lesson = await _lesson(api, database, _at(day, "07:00:01"))
    await api.patch("/v1/me/notification-preferences", headers=keyed(await on_the_phone(lesson["person"])), json=NIGHT, timeout=120.0)
    await _remind(database, lesson["person"]["userId"], lesson["booking_id"], "reminder.2h", _at(day, "05:30:00"))
    calls["email"].clear()
    calls["push"].clear()
    _pin(_at(day, "06:30:00"))
    try:
        await _solo(database, lesson["person"]["userId"])
        await deliver_pending(database)
        [row] = await _state(database, lesson["person"]["userId"])
        assert (row["push"], row["email"], row["attempts"]) == ("pending", "sent", 0)
        assert row["next"].isoformat() == world.utc_stamp(day, "07:00") + "+00:00"
        assert calls["push"] == []
        await database.query(
            "UPDATE sessions SET starts_at = $2::timestamptz, ends_at = $2::timestamptz + interval '1 hour' WHERE id = $1",
            [lesson["session"], _at(day, "07:00:00")],
        )
        await _due(database, lesson["person"]["userId"])
        await _solo(database, lesson["person"]["userId"])
        await deliver_pending(database)
        [gone] = await _state(database, lesson["person"]["userId"])
        assert (gone["push"], gone["email"]) == ("skipped", "sent")
        assert calls["push"] == []
        assert len(calls["email"]) == 1
    finally:
        clock.pin(None)


async def test_hold_releases_before_start_stale_skips(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    day = world.in_days(2)
    calls = _sentinel(monkeypatch)
    first = await _lesson(api, database, _at(day, "08:00:00"))
    await api.patch("/v1/me/notification-preferences", headers=keyed(await on_the_phone(first["person"])), json=NIGHT, timeout=120.0)
    await _remind(database, first["person"]["userId"], first["booking_id"], "reminder.2h", _at(day, "06:00:00"))
    calls["push"].clear()
    _pin(_at(day, "06:30:00"))
    try:
        await _solo(database, first["person"]["userId"])
        await deliver_pending(database)
        [row] = await _state(database, first["person"]["userId"])
        assert row["push"] == "pending"
        await _due(database, first["person"]["userId"])
        _pin(_at(day, "07:05:00"))
        await _solo(database, first["person"]["userId"])
        await deliver_pending(database)
        [sent] = await _state(database, first["person"]["userId"])
        assert sent["push"] == "sent"
        assert len(calls["push"]) == 1
    finally:
        clock.pin(None)


async def test_other_kinds_held_not_skipped_in_quiet(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    day = world.in_days(2)
    calls = _sentinel(monkeypatch)
    lesson = await _lesson(api, database, _at(day, "08:00:00"))
    await api.patch("/v1/me/notification-preferences", headers=keyed(await on_the_phone(lesson["person"])), json=NIGHT, timeout=120.0)
    await enqueue(database, {"userId": lesson["person"]["userId"], "kind": "message.new", "title": "Hi", "body": "x"})
    calls["push"].clear()
    _pin(_at(day, "06:30:00"))
    try:
        await _solo(database, lesson["person"]["userId"])
        await deliver_pending(database)
        [row] = await _state(database, lesson["person"]["userId"])
        assert (row["kind"], row["push"]) == ("message.new", "pending")
        await _due(database, lesson["person"]["userId"])
        _pin(_at(day, "07:05:00"))
        await _solo(database, lesson["person"]["userId"])
        await deliver_pending(database)
        [sent] = await _state(database, lesson["person"]["userId"])
        assert sent["push"] == "sent"
        assert len(calls["push"]) == 1
    finally:
        clock.pin(None)


async def test_gone_booking_skips_push_only(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    day = world.in_days(2)
    calls = _sentinel(monkeypatch)
    surgeries = [
        ("booking cancelled", "UPDATE bookings SET status = 'cancelled' WHERE id = '{b}'"),
        ("session cancelled", "UPDATE sessions SET status = 'cancelled' WHERE id = '{s}'"),
        ("session moved later", "UPDATE sessions SET starts_at = '2026-12-09T15:00:00Z', ends_at = '2026-12-09T16:00:00Z' WHERE id = '{s}'"),
        ("booking removed", "DELETE FROM bookings WHERE id = '{b}'"),
    ]
    for name, template in surgeries:
        lesson = await _lesson(api, database, _at(day, "07:00:00"))
        await _remind(database, lesson["person"]["userId"], lesson["booking_id"], "reminder.2h", _at(day, "05:30:00"))
        await database.query(template.format(b=lesson["booking_id"], s=lesson["session"]))
        calls["push"].clear()
        calls["email"].clear()
        _pin(_at(day, "06:00:00"))
        try:
            await _solo(database, lesson["person"]["userId"])
            await deliver_pending(database)
            [row] = await _state(database, lesson["person"]["userId"])
            assert (row["kind"], row["push"], row["email"]) == ("reminder.2h", "skipped", "sent"), name
            assert calls["push"] == [], name
            assert len(calls["email"]) == 1, name
        finally:
            clock.pin(None)
    other = await _lesson(api, database, _at(day, "07:00:00"))
    stranger = await world.player("Stranger Danger")
    await register_device(database, stranger["userId"], "cc" * 32, "sandbox")
    await database.query("DELETE FROM notifications")
    await _remind(database, stranger["userId"], other["booking_id"], "reminder.2h", _at(day, "05:30:00"))
    await enqueue(database, {"userId": other["person"]["userId"], "kind": "reminder.24h", "title": "No reference", "body": "x"})
    await database.query("UPDATE notifications SET created_at = $1::timestamptz", [_at(day, "05:30:00")])
    _pin(_at(day, "06:00:00"))
    try:
        await deliver_pending(database)
        [foreign] = await _state(database, stranger["userId"])
        assert (foreign["push"], foreign["email"]) == ("skipped", "sent")
        [bare] = await _state(database, other["person"]["userId"])
        assert bare["push"] == "skipped"
        assert calls["push"] == []
    finally:
        clock.pin(None)
