from typing import Any

from app.domains.events.service.refunds import money_state
from app.domains.events.types import RefundBasis


def _reg(**over: Any) -> RefundBasis:
    base: RefundBasis = {
        "status": "confirmed",
        "payMethod": "cash",
        "priceCents": 500,
        "paymentStatus": "due",
        "paidCents": 0,
        "paidExternalCents": 0,
        "feeLeftCents": 0,
        "sentMethod": None,
        "sentAt": None,
        "sentCents": None,
        "balanceDueCents": None,
    }
    base.update(over)
    return base


def test_adjusted_outside_cents_decide_paid_external() -> None:
    reg = _reg(paidCents=100, paidExternalCents=200)
    assert money_state(reg, 0, 100, paid_external_cents=0) == {"paymentStatus": "waived", "balance": 0}


def test_unadjusted_outside_cents_keep_working() -> None:
    reg = _reg(paidCents=200, paidExternalCents=200)
    assert money_state(reg, 500, 0) == {"paymentStatus": "due", "balance": 100}
