from __future__ import annotations

from typing import Any

from app.core import db
from app.domains.payments.service.account import disconnect_payouts, refresh_payout_status, start_payout_onboarding
from app.domains.payments.service.core import charge_pending_off_session
from tests import world


async def _linked(database: db.Db) -> str:
    teacher = await world.coach()
    await database.query(
        "UPDATE providers SET stripe_account_id = 'acct_pay_1', charges_enabled = true, payouts_enabled = true WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher["providerId"]


async def _link(database: db.Db, provider_id: str) -> dict:
    [row] = await database.query(
        'SELECT stripe_account_id AS "accountId", charges_enabled AS "charges", payouts_enabled AS "payouts",'
        ' payouts_disconnected AS "unlinked" FROM providers WHERE id = $1',
        [provider_id],
    )
    return row


async def test_refresh_shows_masked_bank(database: db.Db) -> None:
    provider_id = await _linked(database)
    status = await refresh_payout_status(database, provider_id)
    assert status == {"chargesEnabled": True, "payoutsEnabled": True, "bankLast4": "6789", "bankName": "Dev Bank"}


async def test_refresh_without_account_is_empty(database: db.Db) -> None:
    teacher = await world.coach()
    status = await refresh_payout_status(database, teacher["providerId"])
    assert status == {"chargesEnabled": False, "payoutsEnabled": False, "bankLast4": None, "bankName": None}


async def test_disconnect_keeps_the_id_and_stops_cards(database: db.Db) -> None:
    provider_id = await _linked(database)
    status = await disconnect_payouts(provider_id)
    assert status == {"chargesEnabled": False, "payoutsEnabled": False, "bankLast4": None, "bankName": None}
    assert await _link(database, provider_id) == {"accountId": "acct_pay_1", "charges": False, "payouts": False, "unlinked": True}


async def test_disconnect_twice_stays_disconnected(database: db.Db) -> None:
    provider_id = await _linked(database)
    assert await disconnect_payouts(provider_id) == await disconnect_payouts(provider_id)
    assert await _link(database, provider_id) == {"accountId": "acct_pay_1", "charges": False, "payouts": False, "unlinked": True}


async def test_disconnect_without_account_is_empty(database: db.Db) -> None:
    teacher = await world.coach()
    status = await disconnect_payouts(teacher["providerId"])
    assert status == {"chargesEnabled": False, "payoutsEnabled": False, "bankLast4": None, "bankName": None}


async def test_refresh_after_disconnect_stays_disconnected(database: db.Db) -> None:
    provider_id = await _linked(database)
    await disconnect_payouts(provider_id)
    status = await refresh_payout_status(database, provider_id)
    assert status == {"chargesEnabled": False, "payoutsEnabled": False, "bankLast4": None, "bankName": None}


async def test_connect_again_relinks(database: db.Db) -> None:
    provider_id = await _linked(database)
    await disconnect_payouts(provider_id)
    await start_payout_onboarding(provider_id)
    status = await refresh_payout_status(database, provider_id)
    assert status == {"chargesEnabled": True, "payoutsEnabled": True, "bankLast4": "6789", "bankName": "Dev Bank"}


async def test_due_charge_after_disconnect_fails_like_a_bad_card(database: db.Db, monkeypatch) -> None:
    teacher = await world.coach()
    await database.query(
        "UPDATE providers SET stripe_account_id = 'acct_pay_2', charges_enabled = true, payouts_enabled = true WHERE id = $1",
        [teacher["providerId"]],
    )
    payer = await world.player()
    await database.query(
        """INSERT INTO payments (id, provider_id, payer_user_id, purpose, amount_cents, mode, status, processor, idempotency_key, payment_method_id)
           VALUES ('pay_strand', $1, $2, 'booking', 5000, 'off_session', 'pending', 'dev', 'pay_strand', 'pm_1')""",
        [teacher["providerId"], payer["userId"]],
    )
    await disconnect_payouts(teacher["providerId"])
    from app.domains.payments.service.processor import get_processor

    calls: list[str] = []
    proc = await get_processor()

    async def _charge(req: dict[str, Any]) -> dict[str, Any]:
        calls.append(req["paymentId"])
        return {"ok": True, "paymentIntentId": "pi_no"}

    monkeypatch.setattr(proc, "charge_off_session", _charge)
    outcomes: list[tuple[str, bool]] = []

    async def _outcome(t: db.Db, payment: dict[str, Any], result: dict[str, Any]) -> None:
        outcomes.append((payment["id"], bool(result.get("ok"))))

    assert await charge_pending_off_session(database, _outcome, ["pay_strand"]) == 1
    assert calls == []
    assert outcomes == [("pay_strand", False)]
    [row] = await database.query("SELECT status, failure_message AS message, attempts FROM payments WHERE id = 'pay_strand'")
    assert (row["status"], row["attempts"]) == ("failed", 0)
    assert "set up to take card payments" in (row["message"] or "")
