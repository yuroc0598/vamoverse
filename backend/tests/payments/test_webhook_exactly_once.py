import asyncio

from app.core import db
from app.domains.settlement.service.settlement import apply_processor_event
from tests import world

EXPIRED = {"type": "checkout.expired", "paymentId": "pay_1"}


async def _open_payment() -> None:
    teacher, payer = await world.coach(), await world.player()
    await db.db.query(
        """INSERT INTO payments (id, provider_id, payer_user_id, purpose, amount_cents, mode, status, processor, idempotency_key)
           VALUES ('pay_1', $1, $2, 'booking', 4000, 'checkout', 'pending', 'dev', 'pay_1')""",
        [teacher["providerId"], payer["userId"]],
    )


async def _outcome() -> tuple[str, int]:
    [row] = await db.db.query("SELECT (SELECT status FROM payments WHERE id = 'pay_1') AS status, (SELECT count(*) FROM processed_events) AS events")
    return row["status"], row["events"]


async def test_a_webhook_that_comes_twice_counts_once(database: db.Db) -> None:
    await _open_payment()
    assert await apply_processor_event(database, "evt_twice", EXPIRED, "stripe") == "processed"
    assert await apply_processor_event(database, "evt_twice", EXPIRED, "stripe") == "duplicate"
    assert await _outcome() == ("canceled", 1)


async def test_two_webhooks_at_the_same_moment_count_once(database: db.Db) -> None:
    await _open_payment()
    answers = await asyncio.gather(*[apply_processor_event(database, "evt_race", EXPIRED, "stripe") for _ in range(2)])
    assert sorted(answers) == ["duplicate", "processed"]
    assert await _outcome() == ("canceled", 1)
