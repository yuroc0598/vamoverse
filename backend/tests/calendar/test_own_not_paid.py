from __future__ import annotations

from datetime import UTC, datetime

from app.domains.calendar.service.coach_week import own_entry


def _row(pay_status: str, cancelled: bool = False) -> dict:
    return {
        "id": "bok_1",
        "kind": "booking",
        "title": "Private lesson",
        "coach": "Maria",
        "player": "Alex Rivera",
        "startsAt": datetime(2026, 12, 5, 13, 0, tzinfo=UTC),
        "endsAt": datetime(2026, 12, 5, 14, 0, tzinfo=UTC),
        "cancelled": cancelled,
        "place": "Fremont Tennis Center",
        "self": True,
        "guardian": False,
        "payStatus": pay_status,
    }


def test_unpaid_own_booking_carries_not_paid() -> None:
    assert own_entry(_row("due"), "America/Los_Angeles")["item"]["notPaid"] == "1 hasn’t paid"


def test_settled_or_cancelled_own_booking_carries_no_not_paid() -> None:
    for status in ("paid", "paid_external", "credit", "refunded", "waived"):
        assert own_entry(_row(status), "America/Los_Angeles")["item"]["notPaid"] is None
    assert own_entry(_row("due", cancelled=True), "America/Los_Angeles")["item"]["notPaid"] is None
