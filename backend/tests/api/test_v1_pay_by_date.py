from __future__ import annotations

from datetime import timedelta
from typing import Any
from uuid import uuid4

import httpx

from app.core import clock, db
from app.domains.bookings.repo import todo_fields
from app.shared.time import format_date_time
from tests import world
from tests.api.people import on_the_phone


async def _coach() -> Any:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coach', cancel_window_hours = 24, late_cancel_fee_pct = 50,"
        " stripe_account_id = 'acct_test_pb', charges_enabled = true WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _class(teacher: Any, price_cents: int, methods: list[str], **extra: Any) -> str:
    lesson = await world.lesson(teacher, levelTiers=["advanced"], priceCents=price_cents, methods=methods, **extra)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    return row["id"]


async def _shift(session_id: str, hours: int) -> None:
    await db.db.query(
        "UPDATE sessions SET starts_at = now() + ($2 || ' hours')::interval, ends_at = now() + ($2 || ' hours')::interval + interval '1 hour' WHERE id = $1",
        [session_id, hours],
    )


async def _book(api: httpx.AsyncClient, payer: dict, session_id: str, **wish: object) -> dict:
    made = await api.post("/v1/bookings", headers=_new(await on_the_phone(payer)), json={"sessionId": session_id, **wish})
    assert made.status_code == 201, made.text[:200]
    return made.json()["booking"]


async def _due_at(booking_id: str) -> Any:
    [row] = await db.db.query(todo_fields.BOOKING_FACTS, [[booking_id]])
    return row["dueAt"]


async def test_accept_late_pays_by_today(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    sid = await _class(teacher, 4500, ["venmo"])
    await _shift(sid, 3)
    maya = await world.player("Maya Move")
    asked = await _book(api, maya, sid, method="venmo")
    assert asked["status"] == "requested"
    await db.db.query("UPDATE bookings SET created_at = now() - interval '2 days' WHERE id = $1", [asked["id"]])
    approved = await api.post(f"/v1/coach/bookings/{asked['id']}/approve", headers=_new(await on_the_phone(teacher)), json={})
    assert (approved.status_code, approved.json()["outcome"]) == (200, "confirmed")
    [note] = await db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'booking.approved'", [maya["userId"]])
    [session] = await db.db.query("SELECT timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1", [sid])
    want = format_date_time(clock.business_now(), session["timezone"], {"hour": None, "minute": None})
    assert f"Pay $45 by {want}" in note["body"]
    [row] = await db.db.query("SELECT owed_since, created_at FROM bookings WHERE id = $1", [asked["id"]])
    assert row["owed_since"] is not None and row["owed_since"] > row["created_at"]
    assert clock.ms(await _due_at(asked["id"])) == clock.ms(row["owed_since"])


async def test_added_to_tomorrow_class_pays_by_today(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    lesson = await world.lesson(teacher, priceCents=4500, methods=["venmo"])
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    await _shift(row["id"], 20)
    made = await world.booked(await world.player("Maya Move"), row["id"], method="venmo")
    [brow] = await db.db.query(
        "SELECT b.created_at, s.starts_at FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1", [made["booking"]["id"]]
    )
    assert brow["created_at"] > brow["starts_at"] - timedelta(hours=24)
    assert clock.ms(await _due_at(made["booking"]["id"])) == clock.ms(brow["created_at"])


async def test_booked_ahead_keeps_the_old_day(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    lesson = await world.lesson(teacher, priceCents=4500, methods=["venmo"])
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    await _shift(row["id"], 50)
    made = await world.booked(await world.player("Maya Move"), row["id"], method="venmo")
    [brow] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [row["id"]])
    assert clock.ms(await _due_at(made["booking"]["id"])) == clock.ms(brow["starts_at"] - timedelta(hours=24))


async def test_cash_and_after_session_unchanged(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    cash_lesson = await world.lesson(teacher, priceCents=4500, methods=["cash"])
    [cash_row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [cash_lesson["offering"]["id"]])
    await _shift(cash_row["id"], 3)
    cash = await world.booked(await world.player("Maya Move"), cash_row["id"], method="cash")
    [cash_start] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [cash_row["id"]])
    assert clock.ms(await _due_at(cash["booking"]["id"])) == clock.ms(cash_start["starts_at"])
    card_lesson = await world.lesson(teacher, priceCents=4500, methods=["card"], cardTiming="after_session")
    [card_row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [card_lesson["offering"]["id"]])
    await _shift(card_row["id"], 50)
    card = await world.booked(await world.player("Maya Move"), card_row["id"], method="card")
    [card_end] = await db.db.query("SELECT ends_at FROM sessions WHERE id = $1", [card_row["id"]])
    assert clock.ms(await _due_at(card["booking"]["id"])) == clock.ms(card_end["ends_at"] + timedelta(hours=2))
