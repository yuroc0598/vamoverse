from __future__ import annotations

from datetime import UTC, datetime

import pytest

from app.core import clock
from app.core.errors import AppError
from app.core.settings import override
from app.domains.payments.repo.refunds_due import refund_sums_sql
from app.domains.payments.service.ledger_rows import (
    all_group,
    distinct_person,
    occurrence_date,
)
from app.domains.payments.service.message_ref import (
    MESSAGE_REF_TTL_MS,
    check_message_ref,
    issue_message_ref,
)
from app.domains.payments.service.month import (
    money_totals,
    month_of,
    previous_month_of,
)
from app.domains.payments.service.order_status import group_status_of
from app.domains.payments.service.order_status_logic import order_status_label
from app.domains.payments.service.paid_fix import (
    check_outside_method,
    mark_paid_ways_for,
    outside_methods,
)
from app.domains.payments.service.refunds_due import (
    paid_you_text,
    refund_sent_text,
    refund_views,
)


@pytest.fixture(autouse=True)
def _secret():
    override({"AUTH_SECRET": "test-secret-for-payments"})
    yield
    override(None)


def _claim() -> dict:
    return {"viewer": "usr_1", "rowId": "pending:booking:b1:pay", "before": None, "timezone": "UTC"}


def test_message_ref_round_trip():
    ref = issue_message_ref(_claim(), now=1_000_000)
    checked = check_message_ref(ref, "usr_1", now=1_000_000 + MESSAGE_REF_TTL_MS - 1)
    assert checked == {"kind": "ok", "claim": _claim()}


def test_message_ref_expired():
    ref = issue_message_ref(_claim(), now=1_000_000)
    assert check_message_ref(ref, "usr_1", now=1_000_000 + MESSAGE_REF_TTL_MS) == {"kind": "expired"}


def test_message_ref_wrong_viewer():
    ref = issue_message_ref(_claim(), now=1_000_000)
    assert check_message_ref(ref, "usr_2", now=1_000_000) == {"kind": "invalid"}


def test_message_ref_tampered():
    ref = issue_message_ref(_claim(), now=1_000_000)
    body, mac = ref.split(".")
    assert check_message_ref(f"{body}x.{mac}", "usr_1", now=1_000_000) == {"kind": "invalid"}
    assert check_message_ref(f"{body}.{'0' * len(mac)}", "usr_1", now=1_000_000) == {"kind": "invalid"}
    assert check_message_ref("not-a-ref", "usr_1", now=1_000_000) == {"kind": "invalid"}
    assert check_message_ref(f"{body}.{mac}.extra", "usr_1", now=1_000_000) == {"kind": "invalid"}


def test_message_ref_before_month():
    claim = {**_claim(), "before": "2026-11"}
    ref = issue_message_ref(claim, now=1_000_000)
    assert check_message_ref(ref, "usr_1", now=1_000_000) == {"kind": "ok", "claim": claim}


def test_paid_you_text():
    assert paid_you_text("Alex Rivera", "venmo", 6000) == "Alex Rivera paid you $60 by Venmo"
    assert paid_you_text("Alex Rivera", None) == "Alex Rivera paid you"
    assert paid_you_text("Alex Rivera", "cash") == "Alex Rivera paid you in cash"
    assert paid_you_text("Alex Rivera", "card", 6000) == "Alex Rivera paid you $60"
    assert paid_you_text("Alex Rivera", "venmo") == "Alex Rivera paid you by Venmo"


def test_refund_sent_text():
    assert refund_sent_text("Alex Rivera", 6000, "venmo") == "Alex sent your $60 back by Venmo."
    assert refund_sent_text("Alex", 6000, "cash") == "Alex sent your $60 back in cash."


def test_refund_views():
    assert refund_views(
        {"refundOpenCents": 6000, "refundOpenMethod": "venmo", "refundSentCents": 0, "refundSentMethod": None, "refundSentAt": None},
        player_name="Maya",
        payee_name="Alex Rivera",
        time_zone="America/Los_Angeles",
    ) == {
        "refundDirect": {"amountCents": 6000, "method": "venmo", "payeeName": "Alex Rivera", "confirm": "Did you send Maya $60 by Venmo?"},
        "refundSent": None,
    }
    assert refund_views(
        {
            "refundOpenCents": 0,
            "refundOpenMethod": None,
            "refundSentCents": 2500,
            "refundSentMethod": "cash",
            "refundSentAt": datetime(2026, 12, 20, 18, 0, tzinfo=UTC),
        },
        player_name="Maya",
        payee_name="Alex Rivera",
        time_zone="America/Los_Angeles",
        for_player=True,
    ) == {
        "refundDirect": None,
        "refundSent": {
            "amountCents": 2500,
            "method": "cash",
            "payeeName": "Alex Rivera",
            "at": datetime(2026, 12, 20, 18, 0, tzinfo=UTC),
            "text": "Alex Rivera sent your $25 back in cash · Dec 20",
        },
    }
    assert refund_views(
        {"refundOpenCents": 0, "refundOpenMethod": None, "refundSentCents": 0, "refundSentMethod": None, "refundSentAt": None},
        player_name="Maya",
        payee_name="Alex",
        time_zone="UTC",
    ) == {"refundDirect": None, "refundSent": None}


def test_refund_sums_sql_shape():
    assert refund_sums_sql("booking_id", "b.id").startswith("\n  (SELECT COALESCE")
    assert refund_sums_sql("booking_id", "b.id").endswith('AS "refundSentAt"')
    assert "d.booking_id = b.id" in refund_sums_sql("booking_id", "b.id")
    assert "d.registration_id = r.id" in refund_sums_sql("registration_id", "r.id")


def test_outside_methods():
    assert outside_methods(["card", "venmo", "cash"]) == ["venmo", "cash"]
    assert outside_methods(["card"]) == []
    assert mark_paid_ways_for(["card"], False) == []
    assert mark_paid_ways_for(["card"], True) == ["venmo", "zelle", "cash"]
    assert mark_paid_ways_for([], False) == []


def test_check_outside_method():
    with pytest.raises(AppError) as card_only:
        check_outside_method(["card"], None)
    assert card_only.value.code == "bad_request"
    assert card_only.value.message == "This only takes card payments, so it can’t be marked paid another way."
    assert card_only.value.details == {"reason": "card_only"}
    with pytest.raises(AppError) as not_accepted:
        check_outside_method(["card", "venmo"], "zelle")
    assert not_accepted.value.details == {"reason": "method_not_accepted", "method": "zelle"}
    check_outside_method(["card", "venmo"], None)
    check_outside_method(["card", "venmo"], "venmo")


def test_order_status_label():
    assert order_status_label({"side": "pay", "state": "sent", "amountCents": 6000, "person": "Alex", "method": "venmo"}) == "You paid $60 · waiting for Alex"
    assert order_status_label({"side": "pay", "state": "due", "amountCents": 6000, "person": "Alex", "method": None}) == "To pay"
    assert (
        order_status_label({"side": "receive", "state": "sent", "amountCents": 6000, "person": "Maya", "method": "zelle"}) == "Sent by Zelle · waiting for you"
    )
    assert order_status_label({"side": "receive", "state": "due", "amountCents": 6000, "person": "Maya", "method": None}) == "Waiting for payment"


def test_group_status_of():
    groups = [{"status": {"side": "pay", "ref": "b1"}, "members": [{"kind": "booking", "id": "b1"}, {"kind": "booking", "id": "b2"}]}]
    assert group_status_of(groups, {"kind": "booking", "id": "b2"}, "pay") == {"side": "pay", "ref": "b1"}
    assert group_status_of(groups, {"kind": "booking", "id": "b9"}, "pay") is None
    assert group_status_of(groups, {"kind": "booking", "id": "b2"}, "receive") is None


def test_distinct_person():
    assert distinct_person(["a", "a"]) == "a"
    assert distinct_person(["a", "b"]) is None
    assert distinct_person([]) is None
    assert distinct_person([""]) is None


def test_all_group():
    assert all_group([{"isGroup": True}, {"isGroup": True}]) is True
    assert all_group([{"isGroup": True}, {"isGroup": None}]) is False
    assert all_group([]) is False


def test_occurrence_date():
    assert (
        occurrence_date(
            {"startsAt": datetime(2026, 12, 22, 18, 0, tzinfo=UTC), "timezone": "America/Los_Angeles", "firstDay": None},
            datetime(2026, 1, 1, tzinfo=UTC),
            "UTC",
        )
        == "Tue, Dec 22"
    )
    assert occurrence_date({"startsAt": None, "timezone": None, "firstDay": "2026-12-25"}, datetime(2026, 1, 1, tzinfo=UTC), "UTC") == "Fri, Dec 25"
    assert (
        occurrence_date({"startsAt": None, "timezone": None, "firstDay": None}, datetime(2026, 12, 22, 18, 0, tzinfo=UTC), "America/Los_Angeles")
        == "Tue, Dec 22"
    )


def test_month_helpers():
    assert month_of("2026-12-22") == "2026-12"
    assert previous_month_of("2026-01") == "2025-12"
    assert previous_month_of("2026-12") == "2026-11"


def test_money_totals():
    assert money_totals(
        [
            {"type": "payment", "amountCents": 6000, "platformFeeCents": 100, "processingFeeCents": 50},
            {"type": "refund", "amountCents": -2000, "platformFeeCents": -30, "processingFeeCents": -20},
            {"type": "dispute", "amountCents": 1000, "platformFeeCents": 0, "processingFeeCents": 0},
            {"type": "paid_outside", "amountCents": 3000, "platformFeeCents": 0, "processingFeeCents": 0},
            {"type": "sent_back", "amountCents": -500, "platformFeeCents": 0, "processingFeeCents": 0},
        ]
    ) == {
        "collectedCents": 9000,
        "refundedCents": 2500,
        "platformFeesCents": 70,
        "netCents": 6430,
        "processingFeesCents": 30,
        "disputedCents": 1000,
        "paidOutsideCents": 3000,
        "paidOutsideCount": 1,
    }
    assert money_totals([]) == {
        "collectedCents": 0,
        "refundedCents": 0,
        "platformFeesCents": 0,
        "netCents": 0,
        "processingFeesCents": 0,
        "disputedCents": 0,
        "paidOutsideCents": 0,
        "paidOutsideCount": 0,
    }


def test_clock_unused():
    assert clock.ms(datetime(2026, 12, 22, tzinfo=UTC)) > 0
