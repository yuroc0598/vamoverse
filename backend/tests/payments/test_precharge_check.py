from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from app.core import db
from app.domains.payments.service import core as pay_core
from app.domains.payments.service.orders import fee_shares
from app.domains.payments.service.processor import get_processor
from app.domains.payments.service.quote_core import MoneyQuoteInputs, build_money_quote
from app.domains.settlement.service.settlement import apply_processor_event
from tests import world

CARD = {"id": "pm_pre_4242", "brand": "visa", "last4": "4242"}


async def _live_inputs() -> MoneyQuoteInputs:
    return {"totalCents": 4180, "refundCents": 0, "terms": "Pay by Friday", "deadlineMs": 1798243200000}


async def _payment(database: db.Db, pid: str, amount_cents: int = 4000) -> None:
    teacher, payer = await world.coach(), await world.player()
    [fee] = fee_shares([amount_cents])
    await database.query(
        """INSERT INTO payments (id, provider_id, payer_user_id, purpose, amount_cents, processing_fee_cents, mode, status, processor, idempotency_key)
           VALUES ($1, $2, $3, 'booking', $4, $5, 'checkout', 'pending', 'dev', $1)""",
        [pid, teacher["providerId"], payer["userId"], amount_cents, fee],
    )


async def _opened(database: db.Db, pid: str, live: MoneyQuoteInputs, items: list[dict[str, str]] | None = None) -> None:
    quote = build_money_quote(live)
    await pay_core.open_checkout(
        database,
        pid,
        description="lesson",
        success_url="https://app.test/ok",
        cancel_url="https://app.test/no",
        expires_at=datetime.now(UTC) + timedelta(hours=1),
        items=items,
        quote=quote,
    )


async def _spy(monkeypatch: pytest.MonkeyPatch) -> dict[str, list[str]]:
    calls: dict[str, list[str]] = {"captured": [], "released": []}
    proc = await get_processor()

    async def _capture(payment_intent_id: str, payment_id: str) -> None:
        calls["captured"].append(payment_id)

    async def _release(payment_intent_id: str, payment_id: str) -> None:
        calls["released"].append(payment_id)

    monkeypatch.setattr(proc, "capture_payment", _capture)
    monkeypatch.setattr(proc, "release_payment", _release)
    return calls


def _event(pid: str) -> dict[str, Any]:
    return {"type": "checkout.completed", "paymentId": pid, "paymentIntentId": f"pi_dev_{pid}", "card": CARD}


async def _row(database: db.Db, pid: str) -> dict[str, Any]:
    [row] = await database.query("SELECT status, quote_outcome AS outcome FROM payments WHERE id = $1", [pid])
    return row


async def test_unchanged_quote_captures_and_settles(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    await _payment(database, "pay_same")
    await _opened(database, "pay_same", await _live_inputs())
    calls = await _spy(monkeypatch)

    async def _live(t: db.Db, pid: str) -> MoneyQuoteInputs:
        return await _live_inputs()

    assert await apply_processor_event(database, "evt_same", _event("pay_same"), "dev", _live) == "processed"
    row = await _row(database, "pay_same")
    assert row["status"] == "succeeded"
    assert row["outcome"] == {"ok": True, "reason": None}
    assert calls == {"captured": ["pay_same"], "released": []}


async def test_changed_price_releases_and_keeps_fresh(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    await _payment(database, "pay_price")
    await _opened(database, "pay_price", await _live_inputs())
    calls = await _spy(monkeypatch)

    async def _live(t: db.Db, pid: str) -> MoneyQuoteInputs:
        now = await _live_inputs()
        return {**now, "totalCents": now["totalCents"] + 100}

    assert await apply_processor_event(database, "evt_price", _event("pay_price"), "dev", _live) == "processed"
    row = await _row(database, "pay_price")
    assert row["status"] == "canceled"
    assert row["outcome"]["ok"] is False
    assert row["outcome"]["reason"] == "total_changed"
    assert row["outcome"]["current"]["totalCents"] == 4280
    assert calls == {"captured": [], "released": ["pay_price"]}


async def test_ended_free_time_releases(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    await _payment(database, "pay_free")
    await _opened(database, "pay_free", await _live_inputs())
    calls = await _spy(monkeypatch)

    async def _live(t: db.Db, pid: str) -> MoneyQuoteInputs:
        now = await _live_inputs()
        return {**now, "deadlineMs": None}

    assert await apply_processor_event(database, "evt_free", _event("pay_free"), "dev", _live) == "processed"
    row = await _row(database, "pay_free")
    assert row["status"] == "canceled"
    assert row["outcome"]["reason"] == "deadline_changed"
    assert calls == {"captured": [], "released": ["pay_free"]}


async def test_expired_offer_releases(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    await _payment(database, "pay_offer")
    await _opened(database, "pay_offer", await _live_inputs())
    calls = await _spy(monkeypatch)

    async def _live(t: db.Db, pid: str) -> MoneyQuoteInputs:
        now = await _live_inputs()
        return {**now, "terms": "Offer expired"}

    assert await apply_processor_event(database, "evt_offer", _event("pay_offer"), "dev", _live) == "processed"
    row = await _row(database, "pay_offer")
    assert row["status"] == "canceled"
    assert row["outcome"]["reason"] == "terms_changed"
    assert calls == {"captured": [], "released": ["pay_offer"]}


async def test_same_report_twice_captures_once(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    await _payment(database, "pay_twice")
    await _opened(database, "pay_twice", await _live_inputs())
    calls = await _spy(monkeypatch)

    async def _live(t: db.Db, pid: str) -> MoneyQuoteInputs:
        return await _live_inputs()

    assert await apply_processor_event(database, "evt_twice", _event("pay_twice"), "dev", _live) == "processed"
    assert await apply_processor_event(database, "evt_twice", _event("pay_twice"), "dev", _live) == "duplicate"
    assert (await _row(database, "pay_twice"))["status"] == "succeeded"
    assert calls == {"captured": ["pay_twice"], "released": []}


async def test_checkout_without_quote_releases_as_unverifiable(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    await _payment(database, "pay_old")
    calls = await _spy(monkeypatch)
    assert await apply_processor_event(database, "evt_old", _event("pay_old"), "dev") == "processed"
    row = await _row(database, "pay_old")
    assert row["status"] == "canceled"
    assert row["outcome"] == {"ok": False, "reason": "unverifiable", "current": None}
    assert calls == {"captured": [], "released": ["pay_old"]}


async def test_stored_quote_without_live_quote_releases(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    await _payment(database, "pay_unver")
    await _opened(database, "pay_unver", await _live_inputs())
    calls = await _spy(monkeypatch)
    assert await apply_processor_event(database, "evt_unver", _event("pay_unver"), "dev") == "processed"
    row = await _row(database, "pay_unver")
    assert row["status"] == "canceled"
    assert row["outcome"]["reason"] == "unverifiable"
    assert calls == {"captured": [], "released": ["pay_unver"]}


async def test_group_quote_captures_once_for_all(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher = await world.coach()
    await database.query(
        "UPDATE providers SET safety_status = 'verified', stripe_account_id = 'acct_pre_g', charges_enabled = true WHERE id = $1",
        [teacher["providerId"]],
    )
    person = await world.player()
    [mine] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
    junior = await world.junior(person, "Noah Kim", 2016)
    await database.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [junior["id"]])
    group = await world.lesson(teacher, priceCents=5500, methods=["card"], audience="all")
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    booking = await world.booked(person, session["id"], playerIds=[mine["id"], junior["id"]], method="card")
    order_id = booking["order"]["id"]
    rows = await database.query("SELECT id FROM bookings WHERE order_id = $1 ORDER BY order_position, id", [order_id])
    shares = fee_shares([5500, 5500])
    ids = [
        await pay_core.create_checkout_payment(
            database,
            {
                "providerId": teacher["providerId"],
                "payerUserId": person["userId"],
                "bookingId": rows[i]["id"],
                "orderId": order_id,
                "purpose": "booking",
                "amountCents": 5500,
                "processingFeeCents": shares[i],
            },
        )
        for i in range(2)
    ]
    live_inputs: MoneyQuoteInputs = {"totalCents": 11000 + sum(shares), "refundCents": 0, "terms": "Pay by Friday", "deadlineMs": 1798243200000}
    await _opened(database, ids[0], live_inputs, items=[{"paymentId": pid, "name": f"Kid {i}"} for i, pid in enumerate(ids)])
    calls = await _spy(monkeypatch)
    seen: list[str] = []

    async def _live(t: db.Db, pid: str) -> MoneyQuoteInputs:
        seen.append(pid)
        return live_inputs

    assert await apply_processor_event(database, "evt_group", _event(ids[0]), "dev", _live) == "processed"
    assert seen == [ids[0]]
    assert (await _row(database, ids[0]))["status"] == "succeeded"
    assert (await _row(database, ids[1]))["status"] == "succeeded"
    assert calls["captured"] == [ids[0]]
    assert calls["released"] == []
