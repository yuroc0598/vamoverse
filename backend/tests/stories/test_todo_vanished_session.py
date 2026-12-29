import httpx

from app.core import db as _db
from app.domains.notifications.service import dispatcher
from app.domains.notifications.service.dispatcher import deliver_pending
from app.domains.notifications.service.outbox import enqueue
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def _two_waitlists(api: httpx.AsyncClient) -> tuple[dict, list[str], list[str]]:
    teacher, _ = await help.coach()
    await _db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [teacher["providerId"]])
    sessions: list[str] = []
    bookings: list[str] = []
    for title, hour in (("Winter hitting", "09:00"), ("Spring hitting", "11:00")):
        session = await help.series(teacher, kind="hitting", title=title, capacity=1, priceCents=0, methods=[], startDate=world.in_days(9), startTime=hour)
        holder, _ = await help.player(f"Holder {title}")
        assert (await help.book(api, holder, session))["booking"]["status"] == "confirmed"
        waiter, _ = await help.player(f"Waiter {title.split(' ')[0]}")
        placed = await help.book(api, waiter, session)
        assert placed["booking"]["status"] == "waitlisted"
        sessions.append(session)
        bookings.append(placed["booking"]["id"])
    return teacher, sessions, bookings


async def test_both_waitlist_cards_render_and_count(api: httpx.AsyncClient) -> None:
    teacher, _, _ = await _two_waitlists(api)
    seen = await api.get("/v1/todo", headers=await on_the_phone(teacher))
    assert seen.status_code == 200, seen.text[:200]
    assert [c["text"].find("Winter") >= 0 or c["text"].find("Spring") >= 0 for c in seen.json()["cards"] if c["kind"] == "waiting"] == [True, True]
    assert seen.json()["badge"] == 2


async def test_vanished_session_card_omitted_badge_counts_survivor(api: httpx.AsyncClient) -> None:
    teacher, sessions, bookings = await _two_waitlists(api)
    await _db.db.query("DELETE FROM bookings WHERE session_id = $1", [sessions[0]])
    await _db.db.query("DELETE FROM sessions WHERE id = $1", [sessions[0]])
    seen = await api.get("/v1/todo", headers=await on_the_phone(teacher))
    assert seen.status_code == 200, seen.text[:200]
    assert [c["id"] for c in seen.json()["cards"]] == [f"waiting:{bookings[1]}"]
    assert "Spring hitting" in seen.json()["cards"][0]["text"]
    assert seen.json()["badge"] == 1


async def test_session_badges_survive_vanished_session(api: httpx.AsyncClient) -> None:
    teacher, sessions, _ = await _two_waitlists(api)
    await _db.db.query("DELETE FROM bookings WHERE session_id = $1", [sessions[0]])
    await _db.db.query("DELETE FROM sessions WHERE id = $1", [sessions[0]])
    me = await api.get("/v1/auth/session", headers=await on_the_phone(teacher))
    assert me.status_code == 200, me.text[:200]
    body = me.json()
    assert [t["badge"] for t in body["tabs"] if t["key"] == "calendar"] == [None]
    assert [t["badge"] for t in body["tabs"] if t["key"] == "chat"] == [5]
    assert body["iconCount"] == 5


async def test_push_delivery_carries_surviving_badge(api: httpx.AsyncClient, monkeypatch) -> None:

    teacher, sessions, _ = await _two_waitlists(api)
    registered = await api.post("/v1/devices", headers=await on_the_phone(teacher), json={"token": "c" * 64, "environment": "sandbox"})
    assert registered.status_code == 201, registered.text[:200]
    await _db.db.query("DELETE FROM notifications")
    await enqueue(_db.db, {"userId": teacher["userId"], "kind": "booking.confirmed", "title": "Booked", "body": "x", "link": None})
    await _db.db.query("DELETE FROM bookings WHERE session_id = $1", [sessions[0]])
    await _db.db.query("DELETE FROM sessions WHERE id = $1", [sessions[0]])
    calls: list[dict] = []

    async def fake_push(push: dict) -> str:
        calls.append(push)
        return "sent"

    monkeypatch.setattr(dispatcher, "send_push", fake_push)
    assert await deliver_pending(_db.db) == 1
    assert len(calls) == 1
    assert calls[0]["badge"] == 5
    [row] = await _db.db.query("SELECT push_status AS push FROM notifications")
    assert row["push"] == "sent"
