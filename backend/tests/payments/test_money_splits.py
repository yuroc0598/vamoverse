from __future__ import annotations

from app.domains.payments.service.core import split_refunded_total
from app.domains.payments.service.orders import fee_shares
from app.domains.payments.service.plans import platform_fee_cents
from app.shared.fees import processing_fee_cents


def test_fee_shares_cover_the_fee():
    assert fee_shares([]) == []
    assert fee_shares([0, 0]) == [0, 0]
    assert fee_shares([1000, 1000]) == [45, 46]
    assert sum(fee_shares([1000, 1000])) == processing_fee_cents(2000)
    assert sum(fee_shares([500, 1500, 2500])) == processing_fee_cents(4500)


def test_fee_shares_single_takes_all():
    assert fee_shares([750]) == [processing_fee_cents(750)]


def test_platform_fee_cents():
    assert platform_fee_cents("pro", 10000) == 0
    assert platform_fee_cents("free", 0) == 0
    assert platform_fee_cents("free", 10000) == 200


def test_split_refunded_total_stays_inside():
    payment = {"amountCents": 10000, "processingFeeCents": 400, "refundRequestedCents": 3000, "feeRefundRequestedCents": 120}
    split = split_refunded_total(payment, 3120)
    assert split == {"price": 3000, "fee": 120}
    over = split_refunded_total(payment, 99999)
    assert over["price"] <= payment["amountCents"]
    assert over["fee"] <= payment["processingFeeCents"]
    assert over["price"] + over["fee"] <= 99999
