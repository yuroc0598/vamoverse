from __future__ import annotations

from typing import Any

import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service import booking as booking_svc
from app.domains.bookings.service import checkout
from app.domains.bookings.service import coach as coach_service
from app.domains.payments.schemas import MarkSent
from app.domains.payments.service import core as pay_core
from tests import world


async def _card_coach() -> Any:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET stripe_account_id = $2, charges_enabled = true, venmo_handle = 'coach', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"], "acct_test_claim"],
    )
    return teacher


async def _venmo_booking(teacher: Any, payer: Any, tag: str) -> str:
    group = await world.lesson(teacher, priceCents=4000, methods=["card", "venmo", "zelle"], capacity=8)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    made = await booking_svc.book(db.db, payer, NewBooking(session_id=row["id"], method="venmo"), tag + row["id"])
    return made["booking"]["id"]


async def _open_balance_checkout(booking_id: str, monkeypatch: Any) -> None:
    class _Proc:
        name = "dev"

        async def ensure_customer(self, user: dict[str, Any]) -> str:
            return "cus_test_claim"

        async def create_checkout(self, req: dict[str, Any]) -> dict[str, str]:
            return {"id": "cs_test_claim", "url": "https://pay.test/claim"}

    async def _fake_processor() -> Any:
        return _Proc()

    monkeypatch.setattr(pay_core, "get_processor", _fake_processor)
    await checkout.balance_checkout_url(db.db, booking_id)


async def test_mark_sent_refuses_a_pending_card_checkout(database: db.Db, monkeypatch: Any) -> None:
    teacher = await _card_coach()
    payer = await world.player()
    booking_id = await _venmo_booking(teacher, payer, "claim-pend-")
    await _open_balance_checkout(booking_id, monkeypatch)
    with pytest.raises(AppError) as caught:
        await coach_service.mark_booking_sent(db.db, payer, booking_id, MarkSent(method="venmo"), None)
    assert caught.value.code == "conflict"
    assert caught.value.reason == "card_checkout_pending"
    [row] = await db.db.query("SELECT sent_at FROM bookings WHERE id = $1", [booking_id])
    assert row["sent_at"] is None


async def test_mark_sent_succeeds_without_a_pending_checkout(database: db.Db) -> None:
    teacher = await _card_coach()
    payer = await world.player()
    booking_id = await _venmo_booking(teacher, payer, "claim-free-")
    await coach_service.mark_booking_sent(db.db, payer, booking_id, MarkSent(method="venmo"), None)
    [row] = await db.db.query("SELECT sent_at FROM bookings WHERE id = $1", [booking_id])
    assert row["sent_at"] is not None
