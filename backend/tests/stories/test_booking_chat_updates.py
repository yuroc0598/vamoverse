from __future__ import annotations

import pathlib
from uuid import uuid4

import httpx

from app.core import db as _db
from app.shared.wording import CHAT_UPDATE_KINDS
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as _people


async def _world(api: httpx.AsyncClient) -> tuple[dict, dict, dict, dict, str, str]:
    teacher, coach = await _people.coach("Coach Alex")
    offering = await world.lesson(teacher, kind="private", capacity=1, methods=["cash"], priceCents=5000, startTime="10:00")
    offering2 = await world.lesson(teacher, kind="private", capacity=1, methods=["cash"], priceCents=5000, startTime="14:00")
    first = await _people.session_id(offering["offering"]["id"])
    second = await _people.session_id(offering2["offering"]["id"])
    maya = await world.player("Maya Chen")
    return teacher, coach, maya, await on_the_phone(maya), first, second


async def _book(api: httpx.AsyncClient, mine: dict, session: str) -> str:
    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    return made.json()["booking"]["id"]


async def _thread(api: httpx.AsyncClient, mine: dict, teacher: dict) -> str:
    start = await api.post("/v1/threads", headers=mine, json={"providerId": teacher["providerId"]})
    assert start.status_code in (200, 201), start.text[:200]
    return start.json()["threadId"]


async def _updates(thread_id: str) -> list[tuple]:
    return [
        (r["kind"], r["audience"])
        for r in await _db.db.query(
            "SELECT update_kind AS kind, audience FROM messages WHERE conversation_id = $1 AND kind = 'update' ORDER BY created_at, audience", [thread_id]
        )
    ]


async def _systems(thread_id: str) -> list:
    return [r["kind"] for r in await _db.db.query("SELECT system_kind AS kind FROM messages WHERE conversation_id = $1 AND kind = 'system'", [thread_id])]


async def _read_updates(api: httpx.AsyncClient, headers: dict, thread_id: str) -> list[dict]:
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=headers)
    assert read.status_code == 200, read.text[:200]
    return read.json()["messages"]


async def test_book_into_existing_thread_posts_typed_updates(api: httpx.AsyncClient) -> None:
    teacher, coach, _maya, mine, first, second = await _world(api)
    await _book(api, mine, first)
    thread_id = await _thread(api, mine, teacher)
    await _book(api, mine, second)
    assert await _updates(thread_id) == [
        ("booking_confirmed", "coach"),
        ("booking_confirmed", "others"),
        ("booking_confirmed", "coach"),
        ("booking_confirmed", "others"),
    ]
    assert await _systems(thread_id) == []
    assert len([m for m in await _read_updates(api, mine, thread_id) if m.get("update")]) == 2
    assert len([m for m in await _read_updates(api, coach, thread_id) if m.get("update")]) == 2
    assert next(m["update"]["kind"] for m in await _read_updates(api, mine, thread_id) if m.get("update")) == "booking_confirmed"


async def test_coach_add_player_invite_posts_invite_update(api: httpx.AsyncClient) -> None:
    teacher, coach, maya, mine, first, second = await _world(api)
    await _book(api, mine, first)
    thread_id = await _thread(api, mine, teacher)
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]])
    added = await api.post(f"/v1/coach/sessions/{second}/invites", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"playerId": player["id"]})
    assert added.status_code == 201, added.text[:300]
    assert added.json()["status"] == "invited"
    assert "invite" in [k for k, _a in await _updates(thread_id)]


async def test_coach_move_posts_moved_update(api: httpx.AsyncClient) -> None:
    teacher, coach, _maya, mine, first, _second = await _world(api)
    await _book(api, mine, first)
    thread_id = await _thread(api, mine, teacher)
    moved = await api.post(f"/v1/coach/sessions/{first}/move", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"startTime": "19:30"})
    assert moved.status_code == 200, moved.text[:300]
    assert "booking_moved" in [k for k, _a in await _updates(thread_id)]


async def test_coach_cancel_posts_cancelled_family_cancel_silent(api: httpx.AsyncClient) -> None:
    teacher, coach, _maya, mine, first, second = await _world(api)
    bid = await _book(api, mine, first)
    thread_id = await _thread(api, mine, teacher)
    assert (await api.post(f"/v1/bookings/{bid}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    assert "booking_cancelled" not in [k for k, _a in await _updates(thread_id)]
    await _book(api, mine, second)
    assert (
        await api.post(f"/v1/coach/sessions/{second}/cancel", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"})
    ).status_code == 200
    assert "booking_cancelled" in [k for k, _a in await _updates(thread_id)]


async def test_mark_sent_posts_payment_sent_to_coach(api: httpx.AsyncClient) -> None:
    teacher, coach = await _people.coach("Coach Alex")
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-rivera' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="private", capacity=1, methods=["venmo"], priceCents=5000)
    session = await _people.session_id(offering["offering"]["id"])
    ravi = await world.player("Ravi Shah")
    mine = await on_the_phone(ravi)
    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "venmo"})
    bid = made.json()["booking"]["id"]
    thread_id = await _thread(api, mine, teacher)
    assert (await api.post(f"/v1/bookings/{bid}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})).status_code == 200
    assert ("payment_sent", "coach") in await _updates(thread_id)
    keys = await _db.db.query(
        "SELECT audience, event_key AS k FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'payment_sent'", [thread_id]
    )
    [booking] = await _db.db.query('SELECT sent_at AS "sentAt" FROM bookings WHERE id = $1', [bid])
    stamp = int(booking["sentAt"].timestamp()) * 1000 + booking["sentAt"].microsecond // 1000
    assert next(r["k"] for r in keys if r["audience"] == "coach") == f"payment_sent:{bid}:{stamp}"
    assert teacher and coach


async def test_thread_events_recap_carries_view_booking(api: httpx.AsyncClient) -> None:
    teacher, _coach, _maya, mine, first, second = await _world(api)
    await _book(api, mine, first)
    thread_id = await _thread(api, mine, teacher)
    await _book(api, mine, second)
    seen = await api.get(f"/v1/threads/{thread_id}/events", headers=mine)
    assert seen.status_code == 200, seen.text[:200]
    body = seen.json()
    assert body["todayCount"] == 2
    assert len(body["recap"]) == 2
    assert body["recap"][0]["action"]["label"] == "View booking"
    assert body["recap"][0]["action"]["path"].startswith("/b/")


def test_every_chat_update_kind_has_a_production_caller() -> None:

    root = pathlib.Path(__file__).resolve().parents[2] / "app"
    missing = [kind for kind in CHAT_UPDATE_KINDS if not any(f'"kind": "{kind}"' in p.read_text() for p in root.rglob("*.py"))]
    assert missing == []
