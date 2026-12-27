from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Any

import pytest

from app.core import db
from app.core.db import tx
from app.core.errors import AppError
from app.domains.bookings.coach_schemas import AddPlayer
from app.domains.bookings.schemas import Cancellation, NewBooking
from app.domains.bookings.service import booking as booking_svc
from app.domains.bookings.service import checkout
from app.domains.bookings.service import coach as coach_service
from app.domains.bookings.service import coach_sessions as coach_sessions_svc
from app.domains.bookings.service import invite_answers as invite_answers_svc
from app.domains.bookings.service import pay_method as pay_method_svc
from app.domains.bookings.service.cancel_request import cancel as cancel_booking
from app.domains.payments.schemas import MarkSent
from app.domains.payments.service import core as pay_core
from tests import world


async def _card_coach() -> Any:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET stripe_account_id = $2, charges_enabled = true, venmo_handle = 'coach', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"], "acct_test_race"],
    )
    return teacher


async def _held_booking(teacher: Any, payer: Any, method: str = "card") -> str:
    group = await world.lesson(teacher, priceCents=4000, methods=["card", "venmo", "zelle"], capacity=8)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    made = await booking_svc.book(db.db, payer, NewBooking(session_id=row["id"], method=method), "race-" + row["id"])
    return made["booking"]["id"]


async def test_checkout_open_waits_for_the_booking_lock(database: db.Db) -> None:
    teacher = await _card_coach()
    payer = await world.player()
    booking_id = await _held_booking(teacher, payer)
    async with tx() as t:
        await t.query("SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE", [booking_id])
        task = asyncio.create_task(checkout.booking_checkout_url(db.db, booking_id))
        await asyncio.sleep(0.5)
        assert not task.done()
    url = await asyncio.wait_for(task, 10)
    assert "id=" in url


async def test_concurrent_opens_share_one_stripe_session(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher = await _card_coach()
    payer = await world.player()
    booking_id = await _held_booking(teacher, payer)
    [pay] = await db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'", [booking_id]) or [None]
    if pay is None:
        await checkout.booking_checkout_url(db.db, booking_id)
        [pay] = await db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'", [booking_id])
    await db.db.query("UPDATE payments SET checkout_url = NULL WHERE id = $1", [pay["id"]])
    calls: list[str] = []

    class _Proc:
        async def ensure_customer(self, user: dict[str, Any]) -> str:
            return "cus_test_race"

        async def create_checkout(self, req: dict[str, Any]) -> dict[str, str]:
            calls.append(req["paymentId"])
            await asyncio.sleep(0.2)
            return {"id": f"cs_test_{len(calls)}", "url": f"https://pay.test/{len(calls)}"}

    async def _fake_processor() -> Any:
        return _Proc()

    monkeypatch.setattr(pay_core, "get_processor", _fake_processor)
    urls = await asyncio.gather(
        *(
            pay_core.open_checkout(
                db.db,
                pay["id"],
                description="x",
                success_url="https://app.test/ok",
                cancel_url="https://app.test/no",
                expires_at=datetime.now(UTC),
                quote={"totalCents": 1, "refundCents": 0, "terms": "race", "deadlineMs": None, "version": "v1"},
            )
            for _ in range(3)
        )
    )
    assert len(set(urls)) == 1
    assert calls == [pay["id"]]


async def test_cancel_message_uses_the_final_pay_method(database: db.Db) -> None:
    teacher = await _card_coach()
    payer = await world.player()
    first = await world.lesson(teacher, priceCents=4000, methods=["card", "venmo", "zelle"], capacity=8)
    second = await world.lesson(teacher, priceCents=4000, methods=["card", "venmo", "zelle"], capacity=8, startTime="19:30")
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [first["offering"]["id"]])
    [row2] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [second["offering"]["id"]])
    await booking_svc.book(db.db, payer, NewBooking(session_id=row["id"], method="venmo"), "race-venmo-" + row["id"])
    placed = await coach_sessions_svc.add_player_to_session(db.db, teacher["providerId"], row2["id"], AddPlayer(player_id=payer["playerId"], all_future=False))
    booking_id = placed["results"][0]["bookingId"]
    await invite_answers_svc.accept_invites(db.db, payer, booking_id, None, False, "venmo", True)
    await coach_service.mark_booking_sent(db.db, payer, booking_id, MarkSent(method="venmo"), None)

    async def _change() -> None:
        await pay_method_svc.change_pay_method(db.db, payer, booking_id, None, "zelle")

    async def _cancel() -> Any:
        return await cancel_booking(db.db, teacher, booking_id, Cancellation(), None)

    changed, cancelled = await asyncio.gather(_change(), _cancel(), return_exceptions=True)
    assert changed is None or isinstance(changed, AppError), changed
    [final] = await db.db.query("SELECT pay_method AS method FROM bookings WHERE id = $1", [booking_id])
    want = {"venmo": "by Venmo", "zelle": "by Zelle", "cash": "in cash"}[final["method"]]
    assert want in cancelled["message"], cancelled["message"]
    assert "message" in cancelled and isinstance(cancelled["message"], str)
