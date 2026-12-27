from __future__ import annotations

from datetime import UTC, datetime

import pytest

from app.core import clock
from app.core.errors import AppError
from app.core.settings import override
from app.domains.payments.repo.refunds_due import refund_sums_sql
from app.domains.payments.service.camp_day_text import camp_days_text, confirm_day, for_camp_text, for_lesson_text
from app.domains.payments.service.ledger_rows import (
    all_group,
    completed_rows,
    distinct_person,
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
from app.domains.payments.service.orders import (
    bill_title,
    got_it_confirm,
    got_it_what,
    occurrence_date,
    remind_confirm,
    scheduled_charge_at,
    use_by_day,
)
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
from app.shared.events_format import camp_days_label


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
    assert order_status_label({"side": "pay", "state": "failed", "amountCents": 9300, "person": "Alex", "method": "card"}) == "Card didn’t go through"
    assert order_status_label({"side": "pay", "state": "failed", "amountCents": 4000, "person": "Alex", "method": "cash"}) == "To pay"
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


def test_bill_title():
    assert bill_title("Private lesson", [("Leo", True)], False) == "Leo’s private lesson"
    assert bill_title("Paid Hitting", [("Leo", True)], False) == "Leo’s paid hitting"
    assert bill_title("Junior Development (10–14)", [("Noah", True)], False) == "Noah’s Junior Development (10–14)"
    assert bill_title("Group lesson", [("Noah", True), ("Leo", True)], False) == "Group lesson · Noah and Leo"
    assert bill_title("Winter Junior Camp", [("Noah", True), ("Leo", True)], True) == "Winter Junior Camp · Noah and Leo"
    assert bill_title("Junior Camp", [("Leo", True)], True) == "Junior Camp · Leo"
    assert bill_title("Winter Camp", [("Omar", False)], True) == "Winter Camp"
    assert bill_title("Leo’s private lesson", [("Leo", True)], False) == "Leo’s private lesson"
    assert bill_title("Leo’s private lesson", [("Leo", True)], False, True) == "Refund for Leo’s private lesson"
    assert bill_title("Winter Junior Camp · Noah and Leo", [("Noah", True), ("Leo", True)], True) == "Winter Junior Camp · Noah and Leo"
    assert bill_title("Private lesson", [("Maya", False)], False, True) == "Refund for private lesson"
    assert bill_title("Cardio Tennis", [("Maya", False)], False, True) == "Refund for Cardio Tennis"
    assert bill_title("Family Camp", [("Dave", False), ("Noah", True)], True) == "Family Camp · Dave and Noah"
    assert bill_title("Private lesson", [("Alex", False)], False) == "Private lesson"
    assert bill_title("3.5 Doubles Clinic", [("Alex", False)], False) == "3.5 Doubles Clinic"
    assert bill_title("Private lesson", [("Leo", True)], False, refund=True) == "Refund for Leo’s private lesson"
    assert bill_title("Private lesson", [], False) == "Private lesson"


def _completed(**changes):
    row = {
        "rowId": "r1",
        "at": datetime(2026, 12, 20, tzinfo=UTC),
        "price": 6000,
        "fee": 211,
        "method": "card",
        "key": "k1",
        "providerId": "pro_1",
        "payerId": "usr_1",
        "providerName": "Alex Rivera",
        "payerName": "Li Chen",
        "player": "Noah Chen",
        "title": "Holiday Junior Open",
        "what": "Holiday Junior Open",
        "providerUserId": "u_coach",
        "orderId": None,
        "purchaseId": None,
        "bookingId": "b_1",
        "registrationId": None,
        "isGroup": False,
        "isKid": True,
        "lessonsLeft": None,
        "expiresAt": None,
        "providerZone": "UTC",
        "campDays": None,
        "refundDays": None,
        "billedDays": None,
        "feeDays": None,
        "campStarts": None,
        "startsAt": datetime(2026, 12, 21, tzinfo=UTC),
        "timezone": "UTC",
        "firstDay": None,
        "lastDay": None,
        "orderPos": None,
        "placedId": None,
        "orderSize": 0,
    }
    row.update(changes)
    return row


def test_completed_card_labels_show_fee_line():
    actor = {"userId": "usr_1", "providerId": None}
    [paid] = completed_rows([_completed()], "pay", actor, "UTC")
    assert paid["label"] == "includes $2.11 card fee"
    [refunded] = completed_rows([_completed(price=6000, fee=231)], "refund", actor, "UTC")
    assert refunded["label"] == "includes $2.31 card fee"
    [nofee] = completed_rows([_completed(fee=0)], "pay", actor, "UTC")
    assert nofee["label"] == "Paid by card"


def test_completed_group_names_follow_order_position():
    actor = {"userId": "usr_1", "providerId": None}
    leo = _completed(
        rowId="r9", player="Leo Chen", orderPos=1, placedId="b_9", registrationId="r_9", bookingId=None, title="Winter Junior Camp", what="Winter Junior Camp"
    )
    noah = _completed(
        rowId="r2", player="Noah Chen", orderPos=0, placedId="b_2", registrationId="r_2", bookingId=None, title="Winter Junior Camp", what="Winter Junior Camp"
    )
    [paid] = completed_rows([leo, noah], "pay", actor, "UTC")
    assert paid["title"] == "Winter Junior Camp · Noah and Leo"
    [refunded] = completed_rows([leo, noah], "refund", actor, "UTC")
    assert refunded["title"] == "Refund for Winter Junior Camp · Noah and Leo"


def test_completed_purchase_row_carries_lessons_left():
    actor = {"userId": "usr_1", "providerId": None}
    [row] = completed_rows([_completed(purchaseId="pp_1", bookingId=None, lessonsLeft=7, expiresAt=datetime(2026, 11, 30, tzinfo=UTC))], "pay", actor, "UTC")
    assert row["lessonsLeft"] == 7
    assert row["useBy"] == "2026-11-30"
    [plain] = completed_rows([_completed()], "pay", actor, "UTC")
    assert plain["lessonsLeft"] is None
    assert plain["useBy"] is None


def test_use_by_day_uses_coach_zone():
    assert use_by_day(datetime(2027, 1, 1, 2, 0, tzinfo=UTC), "America/Los_Angeles") == "2026-12-31"
    assert use_by_day(datetime(2027, 1, 1, 2, 0, tzinfo=UTC), "UTC") == "2027-01-01"
    assert use_by_day(None, "UTC") is None


def test_shared_camp_day_names_sessions():
    morning = datetime(2026, 12, 23, 9, 0, tzinfo=UTC)
    afternoon = datetime(2026, 12, 23, 15, 0, tzinfo=UTC)
    assert camp_days_label([morning, afternoon], [morning, afternoon], "UTC") == "Dec 23 at 9 AM and 3 PM"
    assert camp_days_label([morning], [morning, afternoon], "UTC") == "Dec 23 at 9 AM"
    assert camp_days_label([morning, afternoon], [morning], "UTC") is None
    monday = datetime(2026, 12, 21, 18, 0, tzinfo=UTC)
    assert camp_days_label([monday, morning, afternoon], [monday, morning, afternoon], "UTC") == "Dec 21 and Dec 23 at 9 AM and 3 PM"
    assert camp_days_label([monday, morning, monday, morning], [monday, morning, monday, morning], "UTC") is None
    assert camp_days_label([morning, afternoon, morning, afternoon], [morning, afternoon] * 2, "UTC") == "Dec 23 at 9 AM and 3 PM"
    assert camp_days_label([morning, afternoon], [morning, afternoon], "UTC", weekday=True) == "Wed, Dec 23 at 9 AM and 3 PM"
    assert for_camp_text([morning, afternoon], "UTC", datetime(2026, 11, 30, 18, 0, tzinfo=UTC), "UTC", True, [morning, afternoon]) == (
        "For Wed, Dec 23 at 9 AM and 3 PM"
    )


def test_occurrence_date_names_camp_days():
    morning = datetime(2026, 12, 23, 9, 0, tzinfo=UTC)
    afternoon = datetime(2026, 12, 23, 15, 0, tzinfo=UTC)
    single = {"startsAt": None, "timezone": "UTC", "firstDay": "2026-12-23"}
    assert occurrence_date(single, datetime(2026, 1, 1, tzinfo=UTC), "UTC") == "Wed, Dec 23"
    assert occurrence_date(single, datetime(2026, 1, 1, tzinfo=UTC), "UTC", [morning, afternoon], [morning, afternoon]) == "Dec 23 at 9 AM and 3 PM"
    monday = datetime(2026, 12, 21, 18, 0, tzinfo=UTC)
    assert occurrence_date(single, datetime(2026, 1, 1, tzinfo=UTC), "UTC", [monday, morning], [monday, morning]) == "Dec 21 and Dec 23"


def test_got_it_confirms():
    thu = confirm_day(datetime(2026, 12, 3, 18, 0, tzinfo=UTC), "UTC")
    fri = confirm_day(datetime(2026, 12, 4, 18, 0, tzinfo=UTC), "UTC")
    camp_days = camp_days_text([datetime(2026, 12, 21, 18, 0, tzinfo=UTC), datetime(2026, 12, 23, 18, 0, tzinfo=UTC)], "UTC")
    assert thu == "Thu, Dec 3"
    assert camp_days == "Dec 21 and Dec 23"
    assert got_it_confirm(
        "Dave", 30000, None, got_it_what("registration", "Winter Junior Camp", "Winter Junior Camp", [("Noah", True), ("Leo", True)]), camp_days
    ) == ("Received $300 from Dave for Winter Junior Camp (Noah and Leo), Dec 21 and Dec 23?")
    assert got_it_confirm("Dave", 3500, "venmo", got_it_what("booking", "Private lesson", None, [("Leo", True)]), thu) == (
        "Received $35 from Dave by Venmo for Leo’s private lesson, Thu, Dec 3?"
    )
    assert got_it_confirm("Maya", 9000, None, got_it_what("booking", "Private lesson", None, [("Maya", False)]), fri) == (
        "Received $90 from Maya for a private lesson, Fri, Dec 4?"
    )
    assert got_it_confirm("Maya", 2500, None, got_it_what("booking", "Cardio Tennis", None, [("Maya", False)]), fri) == (
        "Received $25 from Maya for Cardio Tennis, Fri, Dec 4?"
    )
    assert got_it_confirm("Dave", 3500, "cash", "Leo’s private lesson", thu) == "Received $35 from Dave in cash for Leo’s private lesson, Thu, Dec 3?"
    assert got_it_confirm("Dave", 3500, None, "Leo’s private lesson", None) == "Received $35 from Dave for Leo’s private lesson?"


def test_remind_confirms():
    assert remind_confirm("Dave", 30000, "Winter Junior Camp · Noah and Leo") == "Remind Dave about $300 for Winter Junior Camp · Noah and Leo?"
    assert remind_confirm("Dave", 3500, "Leo’s private lesson") == "Remind Dave about $35 for Leo’s private lesson?"
    assert remind_confirm("Maya", 9000, "Private lesson") == "Remind Maya about $90 for Private lesson?"
    assert remind_confirm("Maya", 2500, "Cardio Tennis") == "Remind Maya about $25 for Cardio Tennis?"


def test_for_texts():
    assert for_lesson_text(datetime(2026, 11, 28, 18, 0, tzinfo=UTC), "UTC", datetime(2026, 11, 30, 18, 0, tzinfo=UTC), "UTC") == "For Sat, Nov 28"
    assert for_lesson_text(datetime(2026, 11, 25, 18, 0, tzinfo=UTC), "UTC", datetime(2026, 11, 25, 20, 0, tzinfo=UTC), "UTC") is None
    days = [datetime(2026, 12, 21, 18, 0, tzinfo=UTC), datetime(2026, 12, 23, 18, 0, tzinfo=UTC)]
    assert for_camp_text(days, "UTC", datetime(2026, 11, 30, 18, 0, tzinfo=UTC), "UTC") == "For Dec 21 and Dec 23"
    assert for_camp_text([], "UTC", datetime(2026, 11, 30, 18, 0, tzinfo=UTC), "UTC") is None
    assert for_camp_text([datetime(2026, 11, 25, 18, 0, tzinfo=UTC)], "UTC", datetime(2026, 11, 25, 20, 0, tzinfo=UTC), "UTC") is None


def _charge_source(**changes):
    source = {
        "plannedAt": None,
        "cardSaved": True,
        "payMethod": "card",
        "cardTiming": "after_session",
        "paymentStatus": "due",
        "bookingStatus": "confirmed",
        "startsAt": datetime(2026, 12, 4, 17, 0, tzinfo=UTC),
        "endsAt": datetime(2026, 12, 4, 18, 0, tzinfo=UTC),
        "cancelWindowHours": 24,
    }
    source.update(changes)
    return source


def test_scheduled_charge_at():
    now = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)
    assert scheduled_charge_at(_charge_source(), now) == datetime(2026, 12, 4, 20, 0, tzinfo=UTC)
    assert scheduled_charge_at(_charge_source(cardTiming="day_before"), now) == datetime(2026, 12, 3, 17, 0, tzinfo=UTC)
    later = datetime(2026, 12, 5, 12, 0, tzinfo=UTC)
    assert scheduled_charge_at(_charge_source(bookingStatus="attended"), later) is None
    assert scheduled_charge_at(_charge_source(), later) == datetime(2026, 12, 4, 20, 0, tzinfo=UTC), "the hourly job charges it when it records the lesson"
    assert scheduled_charge_at(_charge_source(paymentStatus="failed"), now) is None
    assert scheduled_charge_at(_charge_source(cardSaved=False), now) is None
    assert scheduled_charge_at(_charge_source(payMethod="cash"), now) is None
    assert scheduled_charge_at(_charge_source(cardTiming="at_booking"), now) is None
    planned = datetime(2026, 12, 6, 12, 0, tzinfo=UTC)
    assert scheduled_charge_at(_charge_source(plannedAt=planned), now) == planned
    assert scheduled_charge_at(_charge_source(plannedAt=datetime(2026, 11, 30, 12, 0, tzinfo=UTC)), now) is None
