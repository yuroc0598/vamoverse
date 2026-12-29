from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.students.service.my_coaches import join_coach
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as _people
from tests.stories.conftest import business_at

DEC1 = "2026-12-01T00:25:00.000Z"
DEC3_NOON_PT = "2026-12-03T20:00:00.000Z"


async def _world() -> tuple[dict, dict, dict, dict, dict]:
    business_at(DEC1)
    teacher, coach = await _people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET cancel_window_hours = 24, venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    maya = await world.player("Maya Chen")
    dave = await world.player("Dave Kim")
    [noah] = await _people.kids(dave, ("Noah Kim",), tier="green_ball")
    [prow] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    await join_coach(dave, prow["code"], noah["id"])
    return teacher, coach, maya, dave, noah


async def _pinned(teacher: dict, title: str, start: str, end: str) -> str:
    group = await world.lesson(
        teacher, title=title, kind="private", capacity=1, audience="all", methods=["cash", "venmo"], priceCents=9000, startTime="09:00", startDate="2026-12-04"
    )
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    await _db.db.query("UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1", [session["id"], start, end])
    return session["id"]


async def _thread(teacher: dict, user: dict) -> str:
    [row] = await _db.db.query(
        "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'", [teacher["providerId"], user["userId"]]
    )
    return row["id"]


async def _kinds(thread_id: str) -> list[str]:
    return [
        r["kind"]
        for r in await _db.db.query(
            "SELECT DISTINCT update_kind AS kind FROM messages WHERE conversation_id = $1 AND kind = 'update' ORDER BY kind", [thread_id]
        )
    ]


async def _count(thread_id: str, kind: str) -> int:
    [row] = await _db.db.query("SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = $2", [thread_id, kind])
    return row["n"]


async def _read(api: httpx.AsyncClient, headers: dict, thread_id: str) -> list[dict]:
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=headers)
    assert read.status_code == 200, read.text[:200]
    return read.json()["messages"]


def _line(messages: list[dict], kind: str) -> dict:
    return next(m["update"] for m in messages if (m.get("update") or {}).get("kind") == kind)


async def _events(api: httpx.AsyncClient, headers: dict, thread_id: str, stamp: str = "2026-12-01T00:25:00+00") -> dict:
    await _db.db.query("UPDATE messages SET created_at = $2 WHERE conversation_id = $1 AND kind = 'update'", [thread_id, stamp])
    seen = await api.get(f"/v1/threads/{thread_id}/events", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    body = seen.json()
    assert len(body["recap"]) == body["todayCount"]
    return body


async def _unread(api: httpx.AsyncClient, headers: dict, thread_id: str) -> int:
    threads = await api.get("/v1/threads", headers=headers)
    assert threads.status_code == 200, threads.text[:200]
    return next(t["unread"] for t in threads.json()["items"] if t["id"] == thread_id)


async def _mark_read(api: httpx.AsyncClient, headers: dict, thread_id: str, messages: list[dict]) -> None:
    moved = await api.put(f"/v1/threads/{thread_id}/read-position", headers=headers, json={"throughMessageId": messages[0]["id"]})
    assert moved.status_code == 204, moved.text[:200]


async def test_invite_accept_move_answer_both_copies(api: httpx.AsyncClient) -> None:
    teacher, _coach, _maya, dave, noah = await _world()
    mine, team = await on_the_phone(dave), await on_the_phone(teacher)
    a = await _pinned(teacher, "Private A", "2026-12-04 09:00:00-08", "2026-12-04 10:00:00-08")
    added = await api.post(f"/v1/coach/sessions/{a}/invites", headers={**team, "Idempotency-Key": uuid4().hex}, json={"playerId": noah["id"]})
    assert added.status_code == 201, added.text[:300]
    assert added.json()["status"] == "invited"
    bid = added.json()["bookingId"]
    thread_id = await _thread(teacher, dave)
    assert await _unread(api, mine, thread_id) >= 1
    accepted = await api.post(f"/v1/bookings/{bid}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "cash"})
    assert accepted.status_code == 200, accepted.text[:300]
    assert accepted.json()["confirmed"] == 1
    assert await _kinds(thread_id) == ["booking_confirmed", "invite"]
    family = await _read(api, mine, thread_id)
    group = await _read(api, team, thread_id)
    assert _line(family, "booking_confirmed")["title"] == "Booking confirmed"
    assert _line(group, "booking_confirmed")["title"] == "Booking confirmed"
    assert _line(family, "booking_confirmed")["action"] == {"label": "View booking", "path": f"/b/{bid}"}
    assert _line(group, "booking_confirmed")["action"] == {"label": "View booking", "path": f"/sessions/{a}"}
    ev = await _events(api, mine, thread_id)
    assert "lesson booked" in ev["labels"]
    assert next(r for r in ev["recap"] if r["kind"] == "booking_confirmed")["title"].startswith("You booked")
    coach_ev = await _events(api, team, thread_id)
    assert "Dave Kim" in next(r for r in coach_ev["recap"] if r["kind"] == "booking_confirmed")["title"]
    await _mark_read(api, mine, thread_id, family)
    assert await _unread(api, mine, thread_id) == 0
    moved = await api.post(f"/v1/coach/sessions/{a}/move", headers={**team, "Idempotency-Key": uuid4().hex}, json={"startTime": "11:00"})
    assert moved.status_code == 200, moved.text[:300]
    assert "booking_moved" in await _kinds(thread_id)
    for _ in range(2):
        answer = await api.post(f"/v1/bookings/{bid}/answer-move", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"answer": "ok"})
        if _ == 0:
            assert answer.status_code == 200, answer.text[:300]
        else:
            assert answer.status_code == 409, answer.text[:300]
    assert await _count(thread_id, "booking_moved") == 2
    assert "lesson moved" in _line(await _read(api, mine, thread_id), "booking_moved")["title"].lower()
    assert "lesson moved" in _line(await _read(api, team, thread_id), "booking_moved")["title"].lower()
    assert _line(await _read(api, mine, thread_id), "booking_moved")["action"] == {"label": "View booking", "path": f"/b/{bid}"}
    ev2 = await _events(api, mine, thread_id)
    assert "mov" in " ".join(ev2["labels"])
    assert next(r for r in ev2["recap"] if r["kind"] == "booking_moved")["detail"].startswith("Alex moved")
    ev2coach = await _events(api, team, thread_id)
    assert next(r for r in ev2coach["recap"] if r["kind"] == "booking_moved")["detail"].startswith("You moved")


async def test_family_reschedule_moves_to_listed_target(api: httpx.AsyncClient) -> None:
    teacher, _coach, maya, _dave, _noah = await _world()
    mine = await on_the_phone(maya)
    a = await _pinned(teacher, "Private A", "2026-12-04 09:00:00-08", "2026-12-04 10:00:00-08")
    b = await _pinned(teacher, "Private B", "2026-12-05 11:00:00-08", "2026-12-05 12:00:00-08")
    await _db.db.query("UPDATE sessions SET offering_id = (SELECT offering_id FROM sessions WHERE id = $1) WHERE id = $2", [a, b])
    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": a, "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"]
    targets = await api.get(f"/v1/bookings/{bid}/move-targets", headers=mine)
    assert targets.status_code == 200, targets.text[:300]
    assert targets.json()["allowed"] is True
    assert b in [t["sessionId"] for t in targets.json()["times"]]
    moved = await api.post(f"/v1/bookings/{bid}/move", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": b})
    assert moved.status_code == 200, moved.text[:300]
    [row] = await _db.db.query("SELECT session_id AS s FROM bookings WHERE id = $1", [bid])
    assert row["s"] == b
    thread_id = await _thread(teacher, maya)
    assert await _count(thread_id, "booking_moved") == 0
    [note] = await _db.db.query(
        "SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'booking.moved_by_player' ORDER BY created_at DESC LIMIT 1", [teacher["userId"]]
    )
    assert note["kind"] == "booking.moved_by_player"
    assert (await _events(api, mine, thread_id))["todayCount"] == 1
    await _events(api, await on_the_phone(teacher), thread_id)


async def test_family_free_cancel_silent_coach_late_cancel_posts(api: httpx.AsyncClient) -> None:
    teacher, _coach, maya, _dave, _noah = await _world()
    mine, team = await on_the_phone(maya), await on_the_phone(teacher)
    b = await _pinned(teacher, "Private B", "2026-12-05 11:00:00-08", "2026-12-05 12:00:00-08")
    free = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": b, "method": "cash"})
    assert free.status_code == 201, free.text[:300]
    free_id = free.json()["booking"]["id"]
    terms = await api.get(f"/v1/bookings/{free_id}", headers=mine)
    assert terms.json()["cancelTerms"]["late"] is False
    assert (await api.post(f"/v1/bookings/{free_id}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    thread_id = await _thread(teacher, maya)
    assert "booking_cancelled" not in await _kinds(thread_id)
    business_at(DEC3_NOON_PT)
    a = await _pinned(teacher, "Private A", "2026-12-04 09:00:00-08", "2026-12-04 10:00:00-08")
    late = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": a, "method": "cash"})
    assert late.status_code == 201, late.text[:300]
    late_id = late.json()["booking"]["id"]
    assert (await api.get(f"/v1/bookings/{late_id}", headers=mine)).json()["cancelTerms"]["late"] is True
    assert (await api.post(f"/v1/bookings/{late_id}/cancel", headers={**team, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    assert "booking_cancelled" in await _kinds(thread_id)
    assert _line(await _read(api, mine, thread_id), "booking_cancelled")["action"] == {"label": "View booking", "path": f"/b/{late_id}"}
    assert "cancel" in " ".join((await _events(api, mine, thread_id, "2026-12-03T20:00:00+00"))["labels"])


async def test_waitlist_offers_on_cancel(api: httpx.AsyncClient) -> None:
    teacher, _coach, maya, dave, _noah = await _world()
    e = await _pinned(teacher, "Private E", "2026-12-06 18:00:00-08", "2026-12-06 19:00:00-08")
    assert (
        await api.post("/v1/bookings", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"sessionId": e, "method": "cash"})
    ).status_code == 201
    w = await api.post("/v1/bookings", headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex}, json={"sessionId": e, "method": "cash"})
    assert w.status_code == 201, w.text[:300]
    assert w.json()["booking"]["status"] == "waitlisted"
    thread_id = await _thread(teacher, dave)
    assert "waitlist" in await _kinds(thread_id)
    [mine_row] = await _db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2 AND status = 'confirmed'", [e, maya["userId"]])
    assert (
        await api.post(f"/v1/bookings/{mine_row['id']}/cancel", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={})
    ).status_code == 200
    [promoted] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [w.json()["booking"]["id"]])
    assert promoted["status"] == "offered"
    await _events(api, await on_the_phone(dave), thread_id)
