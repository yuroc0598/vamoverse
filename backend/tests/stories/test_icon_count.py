from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.domains.devices.service.devices import register_device
from app.domains.notifications.service import dispatcher
from app.domains.notifications.service.dispatcher import deliver_pending
from app.domains.notifications.service.outbox import enqueue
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


async def _world(api: httpx.AsyncClient, database: db.Db) -> dict:
    teacher, _ = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    session_id = await people.series(teacher, title="Clinic", capacity=1, priceCents=0, methods=[], audience="all")
    person, _ = await people.player("Maya Chen")
    made = await people.book(api, person, session_id)
    await database.query("UPDATE bookings SET status = 'requested' WHERE id = $1", [made["booking"]["id"]])
    return {"teacher": teacher, "person": person, "booking": made["booking"]["id"]}


async def _me(api: httpx.AsyncClient, who: dict) -> dict:
    response = await api.get("/v1/auth/session", headers=keyed(await on_the_phone(who)), timeout=120.0)
    assert response.status_code == 200, response.text[:200]
    return response.json()


def _tab(badge: dict, key: str) -> int:
    return next(t for t in badge["tabs"] if t["key"] == key)["badge"] or 0


async def _say(api: httpx.AsyncClient, teacher: dict, person: dict, body: str) -> str:
    opened = await api.post(
        "/v1/threads",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={"playerId": person["playerId"]},
        timeout=120.0,
    )
    assert opened.status_code == 201, opened.text[:300]
    thread = opened.json()["threadId"]
    sent = await api.post(
        f"/v1/threads/{thread}/messages",
        headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
        json={"body": body},
        timeout=120.0,
    )
    assert sent.status_code == 201, sent.text[:300]
    return thread


async def test_todo_and_chat_unread_share_one_count(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _world(api, database)
    before = await _me(api, tribe["teacher"])
    assert next(t for t in before["tabs"] if t["key"] == "calendar")["badge"] is None
    assert _tab(before, "calendar") == 0
    assert _tab(before, "chat") == 2
    assert before["chatBadge"] == {"unread": 1, "todo": 1, "total": 2}
    assert before["iconCount"] == 2
    await _say(api, tribe["teacher"], tribe["person"], "Hi coach")
    after = await _me(api, tribe["teacher"])
    assert next(t for t in after["tabs"] if t["key"] == "calendar")["badge"] is None
    assert _tab(after, "chat") == 3
    assert after["chatBadge"] == {"unread": 2, "todo": 1, "total": 3}
    assert after["iconCount"] == _tab(after, "chat") == 3
    assert (await _me(api, tribe["person"]))["iconCount"] == 0


async def test_muted_unread_resolved_read_changes_next_count(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _world(api, database)
    thread = await _say(api, tribe["teacher"], tribe["person"], "one")
    await _say(api, tribe["teacher"], tribe["person"], "two")
    assert (await _me(api, tribe["teacher"]))["iconCount"] == 1 + 3
    coach_headers = keyed(await on_the_phone(tribe["teacher"]))
    muted = await api.put(f"/v1/threads/{thread}/muted", headers=coach_headers, json={"muted": True}, timeout=120.0)
    assert muted.status_code == 200, muted.text[:200]
    assert (await _me(api, tribe["teacher"]))["iconCount"] == 1
    unmuted = await api.put(f"/v1/threads/{thread}/muted", headers=coach_headers, json={"muted": False}, timeout=120.0)
    assert unmuted.status_code == 200, unmuted.text[:200]
    read = await api.put(f"/v1/threads/{thread}/unread", headers=coach_headers, json={"unread": False}, timeout=120.0)
    assert read.status_code == 200, read.text[:200]
    assert (await _me(api, tribe["teacher"]))["iconCount"] == 1
    marked = await api.put(f"/v1/threads/{thread}/unread", headers=coach_headers, json={"unread": True}, timeout=120.0)
    assert marked.status_code == 200, marked.text[:200]
    assert (await _me(api, tribe["teacher"]))["iconCount"] == 2
    declined = await api.post(
        f"/v1/coach/bookings/{tribe['booking']}/decline", headers={**coach_headers, "Idempotency-Key": uuid4().hex}, json={}, timeout=120.0
    )
    assert declined.status_code == 200, declined.text[:200]
    assert (await _me(api, tribe["teacher"]))["iconCount"] == 1


async def test_counting_never_marks_notification_read(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _world(api, database)
    await enqueue(database, {"userId": tribe["teacher"]["userId"], "kind": "booking.confirmed", "title": "Booked", "body": "x"})
    before = await database.query("SELECT id, read_at AS read FROM notifications ORDER BY id")
    await _me(api, tribe["teacher"])
    await _me(api, tribe["teacher"])
    assert await database.query("SELECT id, read_at AS read FROM notifications ORDER BY id") == before


async def test_push_badge_is_icon_count_not_unread_rows(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    tribe = await _world(api, database)
    await _say(api, tribe["teacher"], tribe["person"], "Hi coach")
    await register_device(database, tribe["teacher"]["userId"], "aa" * 32, "sandbox", None)
    await register_device(database, tribe["teacher"]["userId"], "bb" * 32, "production", None)
    await database.query("DELETE FROM notifications")
    for title in ("One", "Two", "Three"):
        await enqueue(database, {"userId": tribe["teacher"]["userId"], "kind": "booking.confirmed", "title": title, "body": "x", "link": None})
    await deliver_pending(database)
    assert len(calls["push"]) == 6
    assert all(p["badge"] == 3 for p in calls["push"])
    assert (await _me(api, tribe["teacher"]))["iconCount"] == 3
    [rows] = await database.query("SELECT count(*)::int AS n FROM notifications WHERE read_at IS NULL")
    assert rows["n"] == 3


async def test_muted_chat_out_of_badge_appless_skipped(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    tribe = await _world(api, database)
    thread = await _say(api, tribe["teacher"], tribe["person"], "Hi coach")
    muted = await api.put(f"/v1/threads/{thread}/muted", headers=keyed(await on_the_phone(tribe["teacher"])), json={"muted": True}, timeout=120.0)
    assert muted.status_code == 200, muted.text[:200]
    await register_device(database, tribe["teacher"]["userId"], "aa" * 32, "sandbox", None)
    await database.query("DELETE FROM notifications")
    await enqueue(database, {"userId": tribe["teacher"]["userId"], "kind": "booking.confirmed", "title": "Booked", "body": "x", "link": None})
    await enqueue(database, {"userId": tribe["person"]["userId"], "kind": "booking.confirmed", "title": "Booked", "body": "x", "link": None})
    await deliver_pending(database)
    assert len(calls["push"]) == 1
    assert calls["push"][0]["token"] == "aa" * 32
    assert calls["push"][0]["badge"] == 1


async def test_unregistered_token_leaves_next_lookup(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    person, _ = await people.player("Maya Chen")
    await register_device(database, person["userId"], "aa" * 32, "sandbox", None)
    await register_device(database, person["userId"], "bb" * 32, "sandbox", None)
    removed = await api.post(
        "/v1/devices/unregister",
        headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
        json={"token": "aa" * 32},
        timeout=120.0,
    )
    assert removed.json() == {"removed": True}
    await enqueue(database, {"userId": person["userId"], "kind": "booking.confirmed", "title": "Booked", "body": "x"})
    await deliver_pending(database)
    assert [p["token"] for p in calls["push"]] == ["bb" * 32]
