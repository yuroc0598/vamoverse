from __future__ import annotations

from app.core import db
from app.domains.payments.service.core import void_payment_refund
from tests import world


async def _payment(database: db.Db, pid: str, requested: int, refunded: int, amount: int = 5000, fee: int = 0, fee_requested: int = 0) -> None:
    teacher, payer = await world.coach(), await world.player()
    await database.query(
        """INSERT INTO payments (id, provider_id, payer_user_id, purpose, amount_cents, mode, status, processor, idempotency_key,
             refund_requested_cents, refunded_cents, payment_intent_id, processing_fee_cents, fee_refund_requested_cents)
           VALUES ($1, $2, $3, 'booking', $6, 'checkout', 'succeeded', 'dev', $1, $4, $5, 'pi_void_1', $7, $8)""",
        [pid, teacher["providerId"], payer["userId"], requested, refunded, amount, fee, fee_requested],
    )


async def _requested(database: db.Db, pid: str) -> int:
    [row] = await database.query("SELECT refund_requested_cents AS n FROM payments WHERE id = $1", [pid])
    return row["n"]


async def _fee_requested(database: db.Db, pid: str) -> int:
    [row] = await database.query("SELECT fee_refund_requested_cents AS n FROM payments WHERE id = $1", [pid])
    return row["n"]


async def test_void_unsent_refund_keeps_other_requests(database: db.Db) -> None:
    await _payment(database, "pay_void", 8000, 0, 8000)
    assert await void_payment_refund(database, "pay_void", 3000) is True
    assert await _requested(database, "pay_void") == 5000


async def test_void_sent_refund_refuses(database: db.Db) -> None:
    await _payment(database, "pay_sent", 5000, 5000)
    assert await void_payment_refund(database, "pay_sent", 3000) is False
    assert await _requested(database, "pay_sent") == 5000


async def test_void_unsent_refund_voids_the_proportional_fee(database: db.Db) -> None:
    await _payment(database, "pay_fee", 8000, 0, 8000, 300, 300)
    assert await void_payment_refund(database, "pay_fee", 3000) is True
    assert await _requested(database, "pay_fee") == 5000
    assert await _fee_requested(database, "pay_fee") == 187


async def test_void_full_refund_leaves_nothing_due(database: db.Db) -> None:
    await _payment(database, "pay_full", 8000, 0, 8000, 300, 300)
    assert await void_payment_refund(database, "pay_full", 8000) is True
    assert (await _requested(database, "pay_full"), await _fee_requested(database, "pay_full")) == (0, 0)
    rows = await database.query(
        "SELECT id FROM payments WHERE id = $1 AND (refund_requested_cents > refunded_cents OR fee_refund_requested_cents > fee_refunded_cents)",
        ["pay_full"],
    )
    assert rows == []
