from datetime import datetime
from zoneinfo import ZoneInfo

import httpx
import pytest

from app.core import clock, db
from app.domains.devices.service.devices import register_device
from app.domains.events.service.reminders import enqueue_event_starting_reminders
from app.domains.notifications.repo import occurrence as occurrence_repo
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


async def _camp(api: httpx.AsyncClient, database: db.Db, first_day: str) -> dict:
    _, headers = await people.coach()
    await people.pay_methods(api, keyed(headers))
    made = await people.make_camp(api, headers, methods=["venmo"], audience="all", title="Junior Camp")
    event_id, option_id = made["event_id"], made["option_id"]
    parent = await world.player("Maya Chen")
    kid = await world.junior(parent, "Kai Chen", 2015)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(await on_the_phone(parent)),
        json={"optionId": option_id, "playerId": kid["id"], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code == 201, signed.text[:300]
    registration_id = signed.json()["registration"]["id"]
    await database.query("UPDATE event_registrations SET status = 'confirmed' WHERE id = $1", [registration_id])
    days = await database.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])
    for i, day in enumerate(days):
        await database.query(
            "UPDATE event_days SET starts_at = $2::timestamptz + make_interval(days => $3),"
            " ends_at = $2::timestamptz + make_interval(days => $3, hours => 3) WHERE id = $1",
            [day["id"], first_day, i],
        )
    await database.query("UPDATE users SET timezone = $2 WHERE id = $1", [parent["userId"], LA])
    await register_device(database, parent["userId"], "dd" * 32, "sandbox")
    await database.query("DELETE FROM notifications")
    return {"person": parent, "event_id": event_id, "registration_id": registration_id, "days": [d["id"] for d in days]}


async def _queue(database: db.Db, user_id: str, registration_id: str, created: str) -> None:
    await enqueue(
        database,
        {"userId": user_id, "kind": "event.starting", "title": "Tomorrow: Junior Camp", "body": "Maya", "dedupeKey": f"event.starting:{registration_id}"},
    )
    await database.query("UPDATE notifications SET created_at = $2 WHERE user_id = $1", [user_id, created])


async def test_event_starting_uses_registration_and_first_day(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    day = world.in_days(2)
    calls = _sentinel(monkeypatch)
    camp = await _camp(api, database, _at(day, "01:00:00"))
    await database.query("UPDATE event_days SET starts_at = now() + interval '5 hours', ends_at = now() + interval '8 hours' WHERE id = $1", [camp["days"][0]])
    await database.query(
        "UPDATE event_days SET starts_at = now() + interval '2 days', ends_at = now() + interval '2 days' + interval '3 hours' WHERE id = $1", [camp["days"][1]]
    )
    await database.query(
        "UPDATE event_days SET starts_at = now() + interval '3 days', ends_at = now() + interval '3 days' + interval '3 hours' WHERE id = $1", [camp["days"][2]]
    )
    assert await enqueue_event_starting_reminders(database) > 0
    [key] = await database.query("SELECT dedupe_key AS k FROM notifications WHERE user_id = $1 AND kind = 'event.starting'", [camp["person"]["userId"]])
    assert key["k"] == f"event.starting:{camp['registration_id']}"
    calls["push"].clear()
    await _solo(database, camp["person"]["userId"])
    await deliver_pending(database)
    [row] = await _state(database, camp["person"]["userId"])
    assert row["push"] == "sent"
    assert len(calls["push"]) == 1


async def test_event_starting_held_or_skipped_at_first_day(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    day = world.in_days(2)
    calls = _sentinel(monkeypatch)
    camp = await _camp(api, database, _at(day, "07:00:01"))
    await api.patch("/v1/me/notification-preferences", headers=keyed(await on_the_phone(camp["person"])), json=NIGHT, timeout=120.0)
    await _queue(database, camp["person"]["userId"], camp["registration_id"], _at(day, "06:00:00"))
    _pin(_at(day, "06:30:00"))
    try:
        await _solo(database, camp["person"]["userId"])
        await deliver_pending(database)
        [row] = await _state(database, camp["person"]["userId"])
        assert (row["push"], row["email"]) == ("pending", "sent")
        assert calls["push"] == []
        await database.query("UPDATE event_days SET starts_at = starts_at - interval '1 second' WHERE starts_at = $1::timestamptz", [_at(day, "07:00:01")])
        await _due(database, camp["person"]["userId"])
        await deliver_pending(database)
        [gone] = await _state(database, camp["person"]["userId"])
        assert (gone["push"], gone["email"]) == ("skipped", "sent")
        assert calls["push"] == []
    finally:
        clock.pin(None)


async def test_event_starting_skips_gone_registration_only_push(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    day = world.in_days(2)
    calls = _sentinel(monkeypatch)
    surgeries = [
        ("registration cancelled", "UPDATE event_registrations SET status = 'cancelled' WHERE id = '{r}'"),
        ("event unpublished", "UPDATE events SET status = 'draft' WHERE id = '{e}'"),
        ("first day cancelled", "UPDATE event_days SET status = 'cancelled' WHERE id = '{d}'"),
    ]
    for name, template in surgeries:
        camp = await _camp(api, database, _at(day, "07:00:00"))
        await _queue(database, camp["person"]["userId"], camp["registration_id"], _at(day, "05:00:00"))
        await database.query(template.format(r=camp["registration_id"], e=camp["event_id"], d=camp["days"][0]))
        calls["push"].clear()
        calls["email"].clear()
        _pin(_at(day, "06:00:00"))
        try:
            await _solo(database, camp["person"]["userId"])
            await deliver_pending(database)
            [row] = await _state(database, camp["person"]["userId"])
            assert (row["push"], row["email"]) == ("skipped", "sent"), name
            assert calls["push"] == [], name
        finally:
            clock.pin(None)
    camp = await _camp(api, database, _at(day, "07:00:00"))
    stranger = await world.player("Stranger Danger")
    await register_device(database, stranger["userId"], "ee" * 32, "sandbox")
    await database.query("DELETE FROM notifications")
    await _queue(database, stranger["userId"], camp["registration_id"], _at(day, "05:00:00"))
    _pin(_at(day, "06:00:00"))
    try:
        await _due(database, stranger["userId"])
        await deliver_pending(database)
        [foreign] = await _state(database, stranger["userId"])
        assert foreign["push"] == "skipped"
        assert calls["push"] == []
    finally:
        clock.pin(None)


async def test_lookup_failure_keeps_push_pending_on_backoff(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    monkeypatch.setattr(occurrence_repo, "START_BY_BOOKING", "SELECT no_such_column")
    monkeypatch.setattr(occurrence_repo, "START_BY_REGISTRATION", "SELECT no_such_column")
    teacher, _ = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    session_id = await people.series(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo"], audience="all")
    session = {"id": session_id}
    person, _ = await people.player("Maya Chen")
    made = await people.book(api, person, session["id"], method="venmo")
    await database.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [made["booking"]["id"]])
    await database.query(
        "UPDATE sessions SET starts_at = now() + interval '90 minutes', ends_at = now() + interval '150 minutes' WHERE id = $1", [session["id"]]
    )
    await database.query("DELETE FROM notifications")
    assert await enqueue_reminders(database) > 0
    calls["email"].clear()
    calls["sms"].clear()
    calls["push"].clear()
    await _solo(database, person["userId"])
    await deliver_pending(database)
    [row] = await _state(database, person["userId"])
    assert (row["kind"], row["push"], row["email"], row["sms"], row["attempts"]) == ("reminder.2h", "pending", "sent", "sent", 1)
    assert calls["push"] == []
    assert len(calls["email"]) == 1
    assert len(calls["sms"]) == 1
    [error] = await database.query("SELECT last_error AS e FROM notifications WHERE user_id = $1", [person["userId"]])
    assert error["e"] is not None
    listed = await api.get("/v1/notifications?limit=10", headers=keyed(await on_the_phone(person)), timeout=120.0)
    assert [i["kind"] for i in listed.json()["items"]] == ["reminder.2h"]


async def test_lookup_failure_not_a_reason_to_send(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    day = world.in_days(2)
    calls = _sentinel(monkeypatch)
    monkeypatch.setattr(occurrence_repo, "START_BY_BOOKING", "SELECT no_such_column")
    monkeypatch.setattr(occurrence_repo, "START_BY_REGISTRATION", "SELECT no_such_column")
    camp = await _camp(api, database, _at(day, "08:00:00"))
    await api.patch("/v1/me/notification-preferences", headers=keyed(await on_the_phone(camp["person"])), json=NIGHT, timeout=120.0)
    await _queue(database, camp["person"]["userId"], camp["registration_id"], _at(day, "06:00:00"))
    _pin(_at(day, "06:30:00"))
    try:
        await _solo(database, camp["person"]["userId"])
        await deliver_pending(database)
        [row] = await _state(database, camp["person"]["userId"])
        assert (row["push"], row["attempts"]) == ("pending", 1)
        assert calls["push"] == []
        _pin(_at(day, "12:00:00"))
        await deliver_pending(database)
        assert calls["push"] == []
    finally:
        clock.pin(None)


async def test_lookup_failure_gives_up_like_others(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    monkeypatch.setattr(occurrence_repo, "START_BY_BOOKING", "SELECT no_such_column")
    monkeypatch.setattr(occurrence_repo, "START_BY_REGISTRATION", "SELECT no_such_column")
    teacher, _ = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    session_id = await people.series(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo"], audience="all")
    session = {"id": session_id}
    person, _ = await people.player("Maya Chen")
    made = await people.book(api, person, session["id"], method="venmo")
    await database.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [made["booking"]["id"]])
    await database.query(
        "UPDATE sessions SET starts_at = now() + interval '90 minutes', ends_at = now() + interval '150 minutes' WHERE id = $1", [session["id"]]
    )
    await database.query("DELETE FROM notifications")
    await enqueue_reminders(database)
    for _ in range(5):
        await database.query("UPDATE notifications SET next_attempt_at = now() - interval '1 minute' WHERE user_id = $1", [person["userId"]])
        await _solo(database, person["userId"])
        await deliver_pending(database)
    [row] = await _state(database, person["userId"])
    assert (row["push"], row["attempts"]) == ("failed", 5)
    assert calls["push"] == []


async def test_lookup_failure_recovers(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    teacher, _ = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    session_id = await people.series(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo"], audience="all")
    session = {"id": session_id}
    person, _ = await people.player("Maya Chen")
    await register_device(database, person["userId"], "ab" * 32, "sandbox")
    made = await people.book(api, person, session["id"], method="venmo")
    await database.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [made["booking"]["id"]])
    await database.query(
        "UPDATE sessions SET starts_at = now() + interval '90 minutes', ends_at = now() + interval '150 minutes' WHERE id = $1", [session["id"]]
    )
    await database.query("DELETE FROM notifications")
    await enqueue_reminders(database)
    calls["email"].clear()
    calls["sms"].clear()
    calls["push"].clear()
    real_booking_start = occurrence_repo.START_BY_BOOKING
    monkeypatch.setattr(occurrence_repo, "START_BY_BOOKING", "SELECT no_such_column")
    monkeypatch.setattr(occurrence_repo, "START_BY_REGISTRATION", "SELECT no_such_column")
    await _solo(database, person["userId"])
    await deliver_pending(database)
    [row] = await _state(database, person["userId"])
    assert row["push"] == "pending"
    monkeypatch.setattr(occurrence_repo, "START_BY_BOOKING", real_booking_start)
    await _due(database, person["userId"])
    await deliver_pending(database)
    [back] = await _state(database, person["userId"])
    assert (back["push"], back["email"]) == ("sent", "sent")
    assert len(calls["push"]) == 1


async def test_lookup_failure_holds_event_starting_too(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    day = world.in_days(2)
    calls = _sentinel(monkeypatch)
    monkeypatch.setattr(occurrence_repo, "START_BY_BOOKING", "SELECT no_such_column")
    monkeypatch.setattr(occurrence_repo, "START_BY_REGISTRATION", "SELECT no_such_column")
    camp = await _camp(api, database, _at(day, "01:00:00"))
    await database.query("UPDATE event_days SET starts_at = now() + interval '5 hours', ends_at = now() + interval '8 hours' WHERE id = $1", [camp["days"][0]])
    await database.query(
        "UPDATE event_days SET starts_at = now() + interval '2 days', ends_at = now() + interval '2 days' + interval '3 hours' WHERE id = $1", [camp["days"][1]]
    )
    await database.query(
        "UPDATE event_days SET starts_at = now() + interval '3 days', ends_at = now() + interval '3 days' + interval '3 hours' WHERE id = $1", [camp["days"][2]]
    )
    await database.query("DELETE FROM notifications")
    assert await enqueue_event_starting_reminders(database) > 0
    calls["email"].clear()
    await _solo(database, camp["person"]["userId"])
    await deliver_pending(database)
    [row] = await _state(database, camp["person"]["userId"])
    assert (row["kind"], row["push"], row["email"], row["attempts"]) == ("event.starting", "pending", "sent", 1)
    assert calls["push"] == []
    assert len(calls["email"]) == 1


async def test_lookup_failure_never_touches_message_push(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    monkeypatch.setattr(occurrence_repo, "START_BY_BOOKING", "SELECT no_such_column")
    monkeypatch.setattr(occurrence_repo, "START_BY_REGISTRATION", "SELECT no_such_column")
    teacher, _ = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    session_id = await people.series(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo"], audience="all")
    session = {"id": session_id}
    person, _ = await people.player("Maya Chen")
    await register_device(database, person["userId"], "ab" * 32, "sandbox")
    await people.book(api, person, session["id"], method="venmo")
    await enqueue(database, {"userId": person["userId"], "kind": "message.new", "title": "Hi", "body": "x"})
    calls["email"].clear()
    calls["push"].clear()
    await _solo(database, person["userId"])
    await deliver_pending(database)
    rows = await _state(database, person["userId"])
    assert [(r["kind"], r["push"]) for r in rows if r["kind"] == "message.new"] == [("message.new", "sent")]
    assert len(calls["push"]) == 1


async def test_dispute_ignores_payments_switch_honors_rest(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    day = world.in_days(2)
    calls = _sentinel(monkeypatch)
    person = await world.player("Maya Chen")
    await register_device(database, person["userId"], "ff" * 32, "sandbox")
    await api.patch("/v1/me/notification-preferences", headers=keyed(await on_the_phone(person)), json={**NIGHT, "payments": False}, timeout=120.0)
    await enqueue(database, {"userId": person["userId"], "kind": "payment.disputed", "title": "Dispute", "body": "x"})
    await enqueue(database, {"userId": person["userId"], "kind": "payment.received", "title": "Paid", "body": "x"})
    _pin(_at(day, "06:30:00"))
    try:
        await _solo(database, person["userId"])
        await deliver_pending(database)
        rows = await _state(database, person["userId"])
        assert next(r for r in rows if r["kind"] == "payment.disputed")["email"] == "sent"
        disputed = next(r for r in rows if r["kind"] == "payment.disputed")
        assert disputed["push"] == "pending"
        received = next(r for r in rows if r["kind"] == "payment.received")
        assert (received["email"], received["sms"], received["push"]) == ("skipped", "skipped", "skipped")
        assert len(calls["email"]) == 1
        await _due(database, person["userId"])
        _pin(_at(day, "07:05:00"))
        await deliver_pending(database)
        rows = await _state(database, person["userId"])
        assert next(r for r in rows if r["kind"] == "payment.disputed")["push"] == "sent"
        assert len(calls["push"]) == 1
    finally:
        clock.pin(None)
