from __future__ import annotations

import asyncio
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.payments.service import processor as _processor
from app.domains.payments.service.core import execute_refunds
from app.domains.payments.service.stripe import StripeProcessor
from app.domains.settlement.service.settlement import apply_processor_event
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money as _money
from tests.stories import people as _people


def _fake_stripe(amount: int) -> tuple[StripeProcessor, list[dict], list[dict]]:
    state = {"refunded": 0, "reversed": 0}
    refunds: list[dict] = []
    reversals: list[dict] = []

    async def retrieve_intent(_id: str, _opts: Any = None) -> Any:
        return SimpleNamespace(latest_charge=SimpleNamespace(amount=amount, amount_refunded=state["refunded"], transfer="tr_1"))

    async def retrieve_charge(_id: str, _opts: Any = None) -> Any:
        return SimpleNamespace(amount=amount, amount_refunded=state["refunded"], transfer="tr_1")

    async def create_refund(params: dict, opts: dict) -> Any:
        refunds.append({"amount": params["amount"], "key": opts["idempotency_key"]})
        state["refunded"] += params["amount"]

    async def retrieve_transfer(_id: str, _opts: Any = None) -> Any:
        return SimpleNamespace(amount=amount - 500, amount_reversed=state["reversed"])

    async def create_reversal(_id: str, params: dict, opts: dict) -> Any:
        reversals.append({"amount": params["amount"], "key": opts["idempotency_key"]})
        state["reversed"] += params["amount"]

    v1 = SimpleNamespace(
        payment_intents=SimpleNamespace(retrieve_async=retrieve_intent),
        charges=SimpleNamespace(retrieve_async=retrieve_charge),
        refunds=SimpleNamespace(create_async=create_refund),
        transfers=SimpleNamespace(retrieve_async=retrieve_transfer, reversals=SimpleNamespace(create_async=create_reversal)),
    )
    processor = StripeProcessor.__new__(StripeProcessor)
    processor._client = SimpleNamespace(v1=v1)
    return processor, refunds, reversals


async def test_stripe_gets_only_what_is_missing_with_stripe_keying() -> None:
    processor, refunds, reversals = _fake_stripe(10000)
    await processor.refund("pi_1", 5000, "pay_1")
    await processor.refund("pi_1", 5000, "pay_1")
    await processor.refund("pi_1", 8000, "pay_1")
    await processor.refund("pi_1", 12000, "pay_1")
    assert refunds == [
        {"amount": 5000, "key": "refund:pay_1:from:0"},
        {"amount": 3000, "key": "refund:pay_1:from:5000"},
        {"amount": 2000, "key": "refund:pay_1:from:8000"},
    ]
    await processor.reverse_transfer("pi_1", 4000, "pay_1")
    await processor.reverse_transfer("pi_1", 4000, "pay_1")
    assert reversals == [{"amount": 4000, "key": "reverse:pay_1:from:0"}]


async def test_same_stripe_total_gives_same_key() -> None:
    processor, refunds, _reversals = _fake_stripe(10000)
    seen: list[int] = []
    release = asyncio.Event()
    real_retrieve = processor._client.v1.payment_intents.retrieve_async

    async def gated_retrieve(_id: str, _opts: Any = None) -> Any:
        seen.append(1)
        if len(seen) < 2:
            await release.wait()
        else:
            release.set()
        return await real_retrieve(_id, _opts)

    processor._client.v1.payment_intents.retrieve_async = gated_retrieve
    await asyncio.gather(processor.refund("pi_1", 5000, "pay_1"), processor.refund("pi_1", 8000, "pay_1"))
    assert {r["key"] for r in refunds} == {"refund:pay_1:from:0"}


async def _paid_booking(api: httpx.AsyncClient) -> tuple[dict, str]:
    teacher = await _money.coach(api, card=True)
    team = await on_the_phone(teacher)
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["card"], cardTiming="at_booking", startDate=world.in_days(5))
    session = await _people.session_id(group["offering"]["id"])
    maya = await world.player("Maya Chen")
    booked = await api.post(
        "/v1/bookings", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "card"}
    )
    assert booked.status_code == 201, booked.text[:300]
    await _people.pay_checkout(api, booked.json()["checkoutUrl"])
    [row] = await _db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booked.json()["booking"]["id"]])
    return team, row["id"]


async def test_second_refund_run_finds_nothing_left(api: httpx.AsyncClient) -> None:

    team, payment_id = await _paid_booking(api)
    calls = []

    class _Slow:
        name = "slow"

        async def refund(self, payment_intent_id: str, refunded_total_cents: int, payment_id: str) -> None:
            calls.append(payment_id)
            await asyncio.sleep(0.05)

    await _db.db.query(
        "UPDATE payments SET refund_requested_cents = amount_cents, fee_refund_requested_cents = processing_fee_cents WHERE id = $1", [payment_id]
    )
    before = _processor._forced
    _processor._forced = _Slow()  # type: ignore[assignment]
    try:
        results = await asyncio.gather(execute_refunds(_db.db, [payment_id]), execute_refunds(_db.db, [payment_id]))
    finally:
        _processor._forced = before
    assert len(calls) == 1
    assert sorted(results) == [0, 1]
    summary = await api.get("/v1/coach/money/summary", headers=team)
    assert summary.json()["refundedCents"] == 4000


async def test_dashboard_refund_counts_as_asked_for(api: httpx.AsyncClient) -> None:

    _team, payment_id = await _paid_booking(api)
    [p] = await _db.db.query("SELECT payment_intent_id AS i FROM payments WHERE id = $1", [payment_id])
    calls = []

    class _Never:
        name = "never"

        async def refund(self, payment_intent_id: str, refunded_total_cents: int, payment_id: str) -> None:
            calls.append(payment_id)

    before = _processor._forced
    _processor._forced = _Never()  # type: ignore[assignment]
    try:
        await apply_processor_event(_db.db, "evt_dashboard", {"type": "payment.refunded", "paymentIntentId": p["i"], "refundedCents": 1500}, "stripe")
        [row] = await _db.db.query("SELECT refund_requested_cents AS asked, refunded_cents AS got FROM payments WHERE id = $1", [payment_id])
        assert (row["asked"], row["got"]) == (1500, 1500)
        await execute_refunds(_db.db, [payment_id])
    finally:
        _processor._forced = before
    assert calls == []
