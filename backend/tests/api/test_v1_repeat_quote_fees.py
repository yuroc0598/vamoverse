from __future__ import annotations

from datetime import timedelta
from typing import Any
from uuid import uuid4

import httpx

from app.core import clock, db
from app.domains.bookings.service.settling import charge_day_before
from app.domains.settlement.service.settlement import process_charges
from app.shared.fees import processing_fee_cents
from tests import world
from tests.api.people import on_the_phone


async def _coach(methods: list[str]) -> Any:
    teacher = await world.coach("Weekly Wendy")
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_test_q', charges_enabled = true, safety_status = 'verified', "
        "cancel_window_hours = 24, late_cancel_fee_pct = 50, venmo_handle = 'coach' WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _clinic(teacher: Any, price_cents: int, methods: list[str], **extra: Any) -> tuple[Any, list[Any]]:
    capacity = extra.pop("capacity", 8)
    group = await world.lesson(
        teacher,
        capacity=capacity,
        priceCents=price_cents,
        methods=methods,
        startDate=world.in_days(2),
        repeat_weekdays=[world.weekday_in(2)],
        end_date=world.in_days(23),
        audience="all",
        **extra,
    )
    rows = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    assert len(rows) == 4
    return group, rows


async def _quote(api: httpx.AsyncClient, phone: dict[str, str], session_id: str, player_ids: list[str], method: str) -> dict[str, Any]:
    quoted = await api.post(
        "/v1/quotes",
        headers=phone,
        json={"sessionId": session_id, "playerIds": player_ids, "method": method, "repeat": {"untilDate": world.in_days(23)}},
    )
    assert quoted.status_code == 200, quoted.text[:300]
    return quoted.json()


async def _settled(api: httpx.AsyncClient, phone: dict[str, str], user_id: str, session_id: str, player_ids: list[str]) -> list[tuple[int, int]]:
    await db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES ('pm_quote_match', $1, 'dev', 'visa', '4242', true)", [user_id]
    )
    made = await api.post(
        "/v1/bookings",
        headers={**phone, "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "playerIds": player_ids, "method": "card", "repeat": {"untilDate": world.in_days(23)}},
    )
    assert made.status_code == 201, made.text[:300]
    bids = [b["id"] for b in made.json()["bookings"]]
    assert len(bids) == 4 * len(player_ids)
    dates = await db.db.query(
        "SELECT s.starts_at, array_agg(b.id) AS ids FROM bookings b JOIN sessions s ON s.id = b.session_id"
        " WHERE b.id = ANY($1) GROUP BY s.starts_at ORDER BY s.starts_at",
        [bids],
    )
    for date in dates:
        clock.pin(date["starts_at"] - timedelta(hours=23))
        try:
            await charge_day_before(db.db, date["ids"])
            pending = await db.db.query("SELECT id FROM payments WHERE booking_id = ANY($1) AND status = 'pending'", [date["ids"]])
            assert len(pending) == len(player_ids)
            await process_charges(db.db, [p["id"] for p in pending])
        finally:
            clock.pin(None)
    paid = await db.db.query(
        "SELECT amount_cents, processing_fee_cents FROM payments WHERE booking_id = ANY($1) AND status = 'succeeded' ORDER BY amount_cents", [bids]
    )
    return [(p["amount_cents"], p["processing_fee_cents"]) for p in paid]


async def test_repeat_class_card_fees_each_date(api: httpx.AsyncClient) -> None:
    teacher = await _coach(["card"])
    _group, rows = await _clinic(teacher, 4000, ["card"])
    payer = await world.player("Weekly Will")
    quote = await _quote(api, await on_the_phone(payer), rows[0]["id"], [payer["playerId"]], "card")
    assert quote["totalCents"] == 16604
    assert quote["feeText"] == "Card fee $6.04"
    [player] = quote["players"]
    assert [(d["priceCents"], d["feeCents"]) for d in player["dates"]] == [(4000, 151)] * 4
    assert all(d["chargeAt"] is not None and d["cardTiming"] == "day_before" for d in player["dates"])


async def test_repeat_class_full_date_counts_nothing(api: httpx.AsyncClient) -> None:
    teacher = await _coach(["card"])
    _group, rows = await _clinic(teacher, 4000, ["card", "venmo"], capacity=1)
    other = await world.player("Seat Sam")
    await world.booked(other, rows[0]["id"], method="venmo")
    payer = await world.player("Weekly Will")
    quote = await _quote(api, await on_the_phone(payer), rows[0]["id"], [payer["playerId"]], "card")
    assert quote["totalCents"] == 12453
    [player] = quote["players"]
    assert [(d["status"], d["feeCents"]) for d in player["dates"]] == [("wait", 0)] + [("book", 151)] * 3


async def test_repeat_class_two_children(api: httpx.AsyncClient) -> None:
    teacher = await _coach(["card"])
    _group, rows = await _clinic(teacher, 4000, ["card"])
    parent = await world.player("Pat Parent")
    first = await world.junior(parent, "Noah Kim", 2015)
    second = await world.junior(parent, "Leo Kim", 2016)
    phone = await on_the_phone(parent)
    quote = await _quote(api, phone, rows[0]["id"], [first["id"], second["id"]], "card")
    assert quote["totalCents"] == 4 * (8000 + processing_fee_cents(8000)) == 33080
    assert [[(d["priceCents"], d["feeCents"]) for d in p["dates"]] for p in quote["players"]] == [[(4000, 135)] * 4] * 2
    paid = await _settled(api, phone, parent["userId"], rows[0]["id"], [first["id"], second["id"]])
    assert paid == [(4000, 135)] * 8
    assert sum(amount + fee for amount, fee in paid) == quote["totalCents"]


async def test_repeat_class_mixed_prices(api: httpx.AsyncClient) -> None:
    teacher = await _coach(["card"])
    _group, rows = await _clinic(teacher, 4000, ["card"])
    await db.db.query("UPDATE sessions SET price_cents = 5000 WHERE id = $1", [rows[2]["id"]])
    payer = await world.player("Weekly Will")
    quote = await _quote(api, await on_the_phone(payer), rows[0]["id"], [payer["playerId"]], "card")
    [player] = quote["players"]
    fees = [processing_fee_cents(4000)] * 2 + [processing_fee_cents(5000)] + [processing_fee_cents(4000)]
    assert [d["feeCents"] for d in player["dates"]] == fees
    assert quote["totalCents"] == 17000 + sum(fees)


async def test_repeat_class_first_date_soon_charges_now(api: httpx.AsyncClient) -> None:
    teacher = await _coach(["card"])
    _group, rows = await _clinic(teacher, 4000, ["card"])
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '20 hours', ends_at = now() + interval '21 hours' WHERE id = $1", [rows[0]["id"]])
    payer = await world.player("Weekly Will")
    quote = await _quote(api, await on_the_phone(payer), rows[0]["id"], [payer["playerId"]], "card")
    [player] = quote["players"]
    assert [d["chargeAt"] is None for d in player["dates"]] == [True, False, False, False]
    assert quote["totalCents"] == 16604


async def test_repeat_class_venmo_has_no_fee(api: httpx.AsyncClient) -> None:
    teacher = await _coach(["venmo"])
    _group, rows = await _clinic(teacher, 4000, ["venmo"])
    payer = await world.player("Weekly Will")
    quote = await _quote(api, await on_the_phone(payer), rows[0]["id"], [payer["playerId"]], "venmo")
    assert (quote["totalCents"], quote["feeText"]) == (16000, None)
    [player] = quote["players"]
    assert [(d["feeCents"], d["chargeAt"]) for d in player["dates"]] == [(0, None)] * 4


async def test_repeat_private_as_before(api: httpx.AsyncClient) -> None:
    teacher = await _coach(["card"])
    group = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        priceCents=4000,
        methods=["card"],
        startDate=world.in_days(2),
        repeat_weekdays=[world.weekday_in(2)],
        end_date=world.in_days(23),
    )
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    payer = await world.player("Weekly Will")
    quote = await _quote(api, await on_the_phone(payer), rows[0]["id"], [payer["playerId"]], "card")
    assert quote["totalCents"] == 16604


async def test_quote_matches_planned_charges_to_the_cent(api: httpx.AsyncClient) -> None:
    teacher = await _coach(["card"])
    _group, rows = await _clinic(teacher, 4000, ["card"])
    payer = await world.player("Weekly Will")
    phone = await on_the_phone(payer)
    quote = await _quote(api, phone, rows[0]["id"], [payer["playerId"]], "card")
    paid = await _settled(api, phone, payer["userId"], rows[0]["id"], [payer["playerId"]])
    assert len(paid) == 4
    [player] = quote["players"]
    assert paid == [(d["priceCents"], d["feeCents"]) for d in player["dates"]]
