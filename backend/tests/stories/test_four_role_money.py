from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money as _money
from tests.stories import people as _people
from tests.stories.conftest import business_at


async def _pinned_card_teacher(api: httpx.AsyncClient, start: str, end: str, methods: list[str]) -> tuple[dict, dict, str]:
    business_at("2026-12-01T00:25:00.000Z")
    teacher = await _money.coach(api, card=True)
    await _db.db.query("UPDATE providers SET cancel_window_hours = 24, venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(
        teacher, title="Private", kind="private", capacity=1, audience="all", methods=methods, priceCents=9000, startTime="18:00", startDate="2026-12-06"
    )
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    await _db.db.query("UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1", [session["id"], start, end])
    return teacher, await on_the_phone(teacher), session["id"]


async def _thread(teacher: dict, user: dict) -> str:
    [row] = await _db.db.query(
        "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'", [teacher["providerId"], user["userId"]]
    )
    return row["id"]


async def _count(thread_id: str, kind: str) -> int:
    [row] = await _db.db.query("SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = $2", [thread_id, kind])
    return row["n"]


async def _read(api: httpx.AsyncClient, headers: dict, thread_id: str) -> list[dict]:
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=headers)
    assert read.status_code == 200, read.text[:200]
    return read.json()["messages"]


def _line(messages: list[dict], kind: str) -> dict:
    return next(m["update"] for m in messages if (m.get("update") or {}).get("kind") == kind)


async def test_venmo_claim_actions_and_card_checkout(api: httpx.AsyncClient) -> None:
    teacher, team, session = await _pinned_card_teacher(api, "2026-12-06 18:00:00-08", "2026-12-06 19:00:00-08", ["cash", "venmo"])
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"]
    assert (await api.post("/v1/coach/money/reminders", headers={**team, "Idempotency-Key": uuid4().hex}, json={"bookingId": bid})).status_code == 200
    thread_id = await _thread(teacher, maya)
    assert await _count(thread_id, "payment_remind") == 2
    await api.post(f"/v1/bookings/{bid}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    await api.post(f"/v1/bookings/{bid}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert await _count(thread_id, "payment_sent") == 2
    coach_line = _line(await _read(api, team, thread_id), "payment_sent")
    family_line = _line(await _read(api, mine, thread_id), "payment_sent")
    assert coach_line["action"] == {"label": "Got it", "path": None}
    assert coach_line["secondAction"] == {"label": "Remind", "path": None}
    assert family_line["action"] == {"label": "View payment", "path": "/money"}
    assert family_line["secondAction"] is None
    assert (await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers={**team, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    assert await _count(thread_id, "payment_received") == 2
    [st] = await _db.db.query("SELECT payment_status AS ps FROM bookings WHERE id = $1", [bid])
    assert st["ps"] == "paid_external"
    card_session = (await _pinned_card_teacher(api, "2026-12-07 18:00:00-08", "2026-12-07 19:00:00-08", ["card"]))[2]
    card = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": card_session, "method": "card"})
    assert card.status_code == 201, card.text[:300]
    await _people.pay_checkout(api, card.json()["checkoutUrl"])
    [paid] = await _db.db.query("SELECT payment_status AS ps FROM bookings WHERE id = $1", [card.json()["booking"]["id"]])
    assert paid["ps"] == "paid"
