from datetime import UTC, datetime

from app.domains.payments.service.account import _summary_upcoming_rows


def _booking(**overrides) -> dict:
    base = {
        "amountCents": 10000,
        "playerOwes": True,
        "paymentStatus": "due",
        "payMethod": None,
        "cardTiming": None,
        "acceptedMethods": ["venmo"],
        "bookingId": "bkg_1",
        "sessionId": "ses_1",
        "playerName": "Mia Kim",
        "payerName": "Dave Kim",
        "sessionTitle": "Lesson",
        "startsAt": datetime(2030, 1, 1, tzinfo=UTC),
        "sentMethod": None,
        "sentAt": None,
        "lastRemindedAt": None,
        "canPayByCard": False,
    }
    base.update(overrides)
    return base


def test_upcoming_without_pay_method_has_no_method_text() -> None:
    [row] = _summary_upcoming_rows([_booking()], "America/Los_Angeles")
    assert row["methodText"] is None


def test_upcoming_charging_and_card_texts() -> None:
    [charging] = _summary_upcoming_rows([_booking(paymentStatus="charging")], "America/Los_Angeles")
    assert "being charged" in charging["methodText"] or charging["methodText"]
    [card] = _summary_upcoming_rows([_booking(payMethod="venmo")], "America/Los_Angeles")
    assert card["methodText"] == "Venmo"
