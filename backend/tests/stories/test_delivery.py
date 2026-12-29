import re

import httpx
import pytest

from app.core import db
from app.domains.notifications.service import dispatcher
from app.domains.notifications.service.dispatcher import deliver_pending, render_sms
from app.domains.notifications.service.ics import sessions_invite
from app.domains.notifications.service.outbox import enqueue
from app.domains.notifications.service.reminders import enqueue_reminders
from app.domains.schedule.service.sessions import get_session
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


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
    return await database.query("SELECT kind, email_status AS email, sms_status AS sms FROM notifications WHERE user_id = $1 ORDER BY kind", [user_id])


async def _verified(api: httpx.AsyncClient, database: db.Db, name: str, phone: str | None = "+14155550100") -> dict:
    person, _ = await people.player(name)
    if phone is not None:
        await database.query("UPDATE users SET phone = $2, phone_verified_at = now() WHERE id = $1", [person["userId"], phone])
    return person


async def test_emails_all_texts_time_sensitive_honors_prefs(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    maya = await _verified(api, database, "Maya Chen")
    await enqueue(database, {"userId": maya["userId"], "kind": "booking.confirmed", "title": "Booked", "body": "Tue 6pm"})
    await enqueue(database, {"userId": maya["userId"], "kind": "session.cancelled", "title": "Cancelled", "body": "Rain", "link": "/b/x"})
    assert await deliver_pending(database) == 2
    assert [(r["kind"], r["email"], r["sms"]) for r in await _statuses(database, maya["userId"])] == [
        ("booking.confirmed", "sent", "skipped"),
        ("session.cancelled", "sent", "sent"),
    ]
    assert len(calls["email"]) == 2
    assert calls["sms"] == [("+14155550100", "Cancelled. Rain http://localhost:3000/b/x")]
    off = await api.patch("/v1/me/account", headers=keyed(await on_the_phone(maya)), json={"notifyEmail": False, "notifySms": False}, timeout=120.0)
    assert off.status_code == 200, off.text[:200]
    await enqueue(database, {"userId": maya["userId"], "kind": "session.moved", "title": "Moved", "body": "Now 7pm"})
    await deliver_pending(database)
    [moved] = [r for r in await _statuses(database, maya["userId"]) if r["kind"] == "session.moved"]
    assert (moved["email"], moved["sms"]) == ("skipped", "skipped")
    assert await deliver_pending(database) == 0


async def test_no_text_unverified_or_off(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    typed, _ = await people.player("Typed Chen")
    await database.query("UPDATE users SET phone = '+14155550111', phone_verified_at = NULL WHERE id = $1", [typed["userId"]])
    quiet, _ = await people.player("Quiet Chen")
    await database.query("UPDATE users SET phone = '+14155550122', phone_verified_at = now(), notify_sms = false WHERE id = $1", [quiet["userId"]])
    for person in (typed, quiet):
        await enqueue(database, {"userId": person["userId"], "kind": "session.cancelled", "title": "Cancelled", "body": "Rain"})
    await deliver_pending(database)
    assert calls["sms"] == []
    assert [r["sms"] for r in await database.query("SELECT sms_status AS sms FROM notifications")] == ["skipped", "skipped"]


async def test_backoff_gives_up_after_five(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    async def boom(email: dict) -> None:
        raise RuntimeError("provider down")

    monkeypatch.setattr(dispatcher, "send_email", boom)
    person, _ = await people.player("Maya Chen")
    await enqueue(database, {"userId": person["userId"], "kind": "booking.confirmed", "title": "Booked", "body": "x"})
    for _ in range(5):
        await database.query("UPDATE notifications SET next_attempt_at = now()")
        await deliver_pending(database)
    assert await database.query("SELECT email_status AS email, attempts FROM notifications") == [{"email": "failed", "attempts": 5}]


async def test_dedupe_key_and_short_sms(database: db.Db) -> None:
    person, _ = await people.player("Maya Chen")
    await enqueue(database, {"userId": person["userId"], "kind": "booking.confirmed", "title": "t", "body": "b", "dedupeKey": "same"})
    await enqueue(database, {"userId": person["userId"], "kind": "booking.confirmed", "title": "t", "body": "b", "dedupeKey": "same"})
    assert await database.query("SELECT 1 FROM notifications") == [{"?column?": 1}]
    assert len(render_sms({"title": "T", "body": "x" * 500, "link": None})) == 278


async def test_day_before_and_two_hours_once_each(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    session_id = await people.series(teacher, title="Clinic", capacity=4, priceCents=0, methods=[], audience="all")
    maya, _ = await people.player("Maya Chen")
    booked = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": session_id}, timeout=120.0)
    assert booked.status_code == 201, booked.text[:300]
    await database.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [booked.json()["booking"]["id"]])
    await people.shift(session_id, 20, 1)
    await enqueue_reminders(database)
    await enqueue_reminders(database)
    await people.shift(session_id, 1, 1)
    await enqueue_reminders(database)
    kinds = await database.query("SELECT kind FROM notifications WHERE user_id = $1 AND kind LIKE 'reminder%' ORDER BY kind", [maya["userId"]])
    assert [r["kind"] for r in kinds] == ["reminder.24h", "reminder.2h"]


async def test_calendar_invite_valid(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    session_id = await people.series(teacher, title="Clinic, 3.5; doubles", capacity=4, priceCents=0, methods=[], audience="all")
    session = await get_session(database, session_id)
    assert session is not None
    ics = sessions_invite([{"session": session, "uid": "bkg_1", "url": "https://vamoverse.app/b/bkg_1"}])
    assert "BEGIN:VEVENT\r\n" in ics
    assert f"SUMMARY:Clinic\\, 3.5\\; doubles · {teacher['displayName']}" in ics

    assert re.search(r"DTSTART:\d{8}T\d{6}Z", ics)
    assert all(len(line) <= 75 for line in ics.split("\r\n"))
