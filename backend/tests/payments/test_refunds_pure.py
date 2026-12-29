from app.domains.events.service.refunds import back_words, refund_pct_for


def test_back_words_branches() -> None:
    assert back_words(100, 200, "venmo") == "$1 back to their card + $2 you send back by Venmo"
    assert back_words(100, 0, "cash") == "$1 back to their card"
    assert back_words(0, 200, "zelle") == "$2 — you send it back by Zelle"
    assert back_words(0, 0, "venmo") == "nothing back"


def test_refund_pct_no_start_returns_full() -> None:
    assert refund_pct_for({"refundFullDaysBefore": 7, "lateRefundPct": 0}, None) == 100
