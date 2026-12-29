from datetime import UTC, datetime

from app.domains.events.service import refunds


def test_back_words_branches() -> None:
    assert refunds.back_words(1000, 2000, "venmo") == "$10 back to their card + $20 you send back by Venmo"
    assert refunds.back_words(1000, 0, "venmo") == "$10 back to their card"
    assert refunds.back_words(0, 2000, "cash") == "$20 — you send it back in cash"
    assert refunds.back_words(0, 0, "venmo") == "nothing back"


def test_refund_pct_branches() -> None:

    assert refunds.refund_pct_for({"refundFullDaysBefore": 7, "lateRefundPct": 50}, None, 0) == 100
    far = datetime(2027, 6, 1, tzinfo=UTC)
    near = datetime(1970, 1, 4, tzinfo=UTC)
    assert refunds.refund_pct_for({"refundFullDaysBefore": 7, "lateRefundPct": 50}, far, 0) == 100
    assert refunds.refund_pct_for({"refundFullDaysBefore": 7, "lateRefundPct": 50}, near, 0) == 50
