from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta

import pytest

from app.core import db
from app.domains.payments.service.core import drop_scheduled_charge, move_scheduled_charge
from app.domains.payments.service.orders import fee_shares, money_back_for_spots, quote_spot_refund
from app.shared.fees import processing_fee_cents
from tests import world


def test_quote_5680_for_271_275() -> None:
    prices = [5500, 5500]
    shares = fee_shares(prices)
    assert shares == [180, 180]
    paid = sum(prices) + sum(shares)
    assert paid == 11360
    first = quote_spot_refund(prices, shares, paid, [0])
    assert first["refundCents"] == 5680
    assert first["keptCents"] == 5680
    assert [s["refundCents"] for s in first["perSpot"]] == [5680, 0]
    second = quote_spot_refund(prices, shares, paid, [1])
    assert second["refundCents"] == 5680
    assert second["keptCents"] == 5680
    assert [s["refundCents"] for s in second["perSpot"]] == [0, 5680]


def test_quote_3106_for_278_last_takes_leftover() -> None:
    prices = [3000, 3000]
    shares = fee_shares(prices)
    assert shares == [105, 106]
    assert sum(shares) == processing_fee_cents(6000)
    paid = 6211
    leo = quote_spot_refund(prices, shares, paid, [1])
    assert leo["refundCents"] == 3106
    assert leo["keptCents"] == 3105
    noah = quote_spot_refund(prices, shares, paid, [0])
    assert noah["refundCents"] == 3105
    assert noah["keptCents"] == 3106


def test_quote_7731_for_281() -> None:
    prices = [7500, 7500, 7500, 7500]
    shares = fee_shares(prices)
    assert shares == [231, 231, 231, 234]
    paid = 30927
    one = quote_spot_refund(prices, shares, paid, [0])
    assert one["refundCents"] == 7731
    assert one["keptCents"] == 23196


def test_quote_15462_for_299_keeps_paid_order() -> None:
    prices = [7500, 7500, 7500, 7500]
    shares = fee_shares(prices)
    paid = 30927
    moved = quote_spot_refund(prices, shares, paid, [0, 1])
    assert moved["refundCents"] == 15462
    assert moved["keptCents"] == 15465
    dated = quote_spot_refund(prices, shares, paid, [2, 3])
    assert dated["refundCents"] == 15465


def test_quote_3636_for_268() -> None:
    prices = [3500]
    shares = fee_shares(prices)
    assert shares == [processing_fee_cents(3500)]
    paid = sum(prices) + sum(shares)
    assert paid == 3636
    one = quote_spot_refund(prices, shares, paid, [0])
    assert one["refundCents"] == 3636
    assert one["keptCents"] == 0


def test_quote_never_exceeds_paid() -> None:
    prices = [5500, 5500]
    shares = [180, 180]
    capped = quote_spot_refund(prices, shares, 5000, [0, 1])
    assert capped["refundCents"] == 5000
    assert capped["keptCents"] == 0
    assert sum(s["refundCents"] for s in capped["perSpot"]) == 5000
    assert capped["perSpot"][0]["refundCents"] == 5000
    assert capped["perSpot"][1]["refundCents"] == 0


def test_quote_ignores_duplicates_and_outside() -> None:
    prices = [5500, 5500]
    shares = [180, 180]
    paid = 11360
    one = quote_spot_refund(prices, shares, paid, [0, 0, 5, -1])
    assert one["refundCents"] == 5680
    assert [s["refundCents"] for s in one["perSpot"]] == [5680, 0]
    none = quote_spot_refund(prices, shares, paid, [])
    assert none["refundCents"] == 0
    assert none["keptCents"] == paid


def test_back_single_card_for_271() -> None:
    back = money_back_for_spots([{"priceCents": 5500, "cardFeeCents": 180, "way": "card", "method": None, "lessons": 0}])
    assert back["totalCents"] == 5680
    assert back["lines"] == [{"way": "card", "method": None, "priceCents": 5500, "cardFeeCents": 180, "lessons": 0}]


def test_back_two_cards_for_281() -> None:
    back = money_back_for_spots(
        [
            {"priceCents": 7500, "cardFeeCents": 231, "way": "card", "method": None, "lessons": 0},
            {"priceCents": 3750, "cardFeeCents": 0, "way": "card", "method": None, "lessons": 0},
        ]
    )
    assert back["totalCents"] == 11481
    assert [line["priceCents"] for line in back["lines"]] == [7500, 3750]


def test_back_coach_sends_if_arrived_prepaid_off_bill_not_charged_nothing() -> None:
    sends = money_back_for_spots([{"priceCents": 9000, "cardFeeCents": 0, "way": "coach_sends", "method": "zelle", "lessons": 0}])
    assert sends["totalCents"] == 9000
    assert sends["lines"][0]["method"] == "zelle"
    arrived = money_back_for_spots([{"priceCents": 9000, "cardFeeCents": 0, "way": "if_arrived", "method": "venmo", "lessons": 0}])
    assert arrived["totalCents"] == 9000
    lessons = money_back_for_spots([{"priceCents": 0, "cardFeeCents": 0, "way": "prepaid", "method": None, "lessons": 2}])
    assert lessons["totalCents"] == 0
    assert lessons["lines"][0]["lessons"] == 2
    off = money_back_for_spots([{"priceCents": 7500, "cardFeeCents": 231, "way": "off_bill", "method": None, "lessons": 0}])
    assert off["totalCents"] == 7731
    dropped = money_back_for_spots([{"priceCents": 5500, "cardFeeCents": 180, "way": "not_charged", "method": None, "lessons": 0}])
    assert dropped["totalCents"] == 5680
    none = money_back_for_spots([])
    assert none["totalCents"] == 0
    assert none["lines"][0]["way"] == "nothing"


def test_back_refuses_missing_method_for_coach_sends_and_if_arrived() -> None:
    with pytest.raises(ValueError):
        money_back_for_spots([{"priceCents": 9000, "cardFeeCents": 0, "way": "coach_sends", "method": None, "lessons": 0}])
    with pytest.raises(ValueError):
        money_back_for_spots([{"priceCents": 9000, "cardFeeCents": 0, "way": "if_arrived", "method": None, "lessons": 0}])


async def _scheduled_booking(database: db.Db) -> str:
    teacher = await world.coach()
    person = await world.player()
    group = await world.lesson(teacher, priceCents=5500, methods=["cash"], audience="adults")
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    booking = await world.booked(person, session["id"])
    bid = booking["booking"]["id"]
    await database.query(
        """INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key, charge_at)
           VALUES ($1, $2, $3, 'booking', $4, 5500, 'off_session', 'pending', 'dev', $1, $5)""",
        [f"pay_{bid[-8:]}", teacher["providerId"], person["userId"], bid, datetime.now(UTC) + timedelta(days=1)],
    )
    return bid


async def test_move_updates_charge_at_and_repeats(database: db.Db) -> None:
    bid = await _scheduled_booking(database)
    when = datetime.now(UTC).replace(microsecond=0) + timedelta(days=2)
    assert await move_scheduled_charge(database, booking_id=bid, new_charge_at=when) == 1
    [row] = await database.query("SELECT charge_at AS at FROM payments WHERE booking_id = $1", [bid])
    assert row["at"] == when
    assert await move_scheduled_charge(database, booking_id=bid, new_charge_at=when) == 1


async def test_drop_cancels_once_then_nothing(database: db.Db) -> None:
    bid = await _scheduled_booking(database)
    assert await drop_scheduled_charge(database, booking_id=bid) == 1
    [row] = await database.query("SELECT status FROM payments WHERE booking_id = $1", [bid])
    assert row["status"] == "canceled"
    assert await drop_scheduled_charge(database, booking_id=bid) == 0


async def test_two_drops_at_once_cancel_once(database: db.Db) -> None:
    bid = await _scheduled_booking(database)
    answers = await asyncio.gather(*[drop_scheduled_charge(database, booking_id=bid) for _ in range(2)])
    assert sorted(answers) == [0, 1]
    [row] = await database.query("SELECT status FROM payments WHERE booking_id = $1", [bid])
    assert row["status"] == "canceled"


async def test_two_moves_at_once_keep_one_time(database: db.Db) -> None:
    bid = await _scheduled_booking(database)
    when = datetime.now(UTC).replace(microsecond=0) + timedelta(days=3)
    answers = await asyncio.gather(*[move_scheduled_charge(database, booking_id=bid, new_charge_at=when) for _ in range(2)])
    assert answers == [1, 1]
    [row] = await database.query("SELECT charge_at AS at FROM payments WHERE booking_id = $1", [bid])
    assert row["at"] == when


def test_fee_split_four_equal_spots_last_takes_leftover() -> None:
    prices = [3750, 3750, 3750, 3750]
    shares = fee_shares(prices)
    assert shares == [119, 119, 119, 122]
    assert sum(shares) == processing_fee_cents(15000) == 479


def test_fee_split_single_spot_takes_all() -> None:
    prices = [7500]
    shares = fee_shares(prices)
    assert shares == [processing_fee_cents(7500)] == [255]


def test_refund_one_of_four_never_exceeds_taken() -> None:
    prices = [3750, 3750, 3750, 3750]
    shares = [119, 119, 119, 122]
    paid = 15479
    one = quote_spot_refund(prices, shares, paid, [0])
    assert one["refundCents"] == 3869
    assert one["keptCents"] == 11610
    assert one["refundCents"] + one["keptCents"] == paid
    last = quote_spot_refund(prices, shares, paid, [3])
    assert last["refundCents"] == 3872
    assert last["keptCents"] == 11607
    assert last["refundCents"] + last["keptCents"] == paid
