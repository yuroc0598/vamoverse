from __future__ import annotations

import asyncio

from app.domains.payments.service.quote_core import build_money_quote, check_money_quote


def test_quote_check_passes_when_nothing_changed() -> None:
    sent = build_money_quote({"totalCents": 26293, "refundCents": 8764, "terms": "free", "deadlineMs": 1000})
    same = check_money_quote(sent, {"totalCents": 26293, "refundCents": 8764, "terms": "free", "deadlineMs": 1000})
    assert same["ok"] is True
    assert same["reason"] is None
    assert same["current"]["version"] == sent["version"]


def test_quote_fails_when_price_changed_for_92() -> None:
    sent = build_money_quote({"totalCents": 4000, "refundCents": 4000, "terms": "free", "deadlineMs": 1000})
    now = check_money_quote(sent, {"totalCents": 6500, "refundCents": 6500, "terms": "free", "deadlineMs": 1000})
    assert now["ok"] is False
    assert now["reason"] == "total_changed"
    assert now["current"]["totalCents"] == 6500


def test_quote_fails_when_refund_changed_for_279() -> None:
    sent = build_money_quote({"totalCents": 30927, "refundCents": 3750, "terms": "half", "deadlineMs": 1000})
    now = check_money_quote(sent, {"totalCents": 30927, "refundCents": 0, "terms": "none", "deadlineMs": 1000})
    assert now["ok"] is False
    assert now["reason"] == "refund_changed"
    assert now["current"]["refundCents"] == 0


def test_quote_fails_when_both_refunds_changed_for_281() -> None:
    sent = build_money_quote({"totalCents": 30927, "refundCents": 11481, "terms": "mixed", "deadlineMs": 1000})
    now = check_money_quote(sent, {"totalCents": 30927, "refundCents": 7500, "terms": "late", "deadlineMs": 2000})
    assert now["ok"] is False
    assert now["reason"] == "refund_changed"


def test_quote_reports_refund_when_refund_and_terms_change_together() -> None:
    sent = build_money_quote({"totalCents": 26293, "refundCents": 8764, "terms": "free", "deadlineMs": 1000})
    now = check_money_quote(sent, {"totalCents": 26293, "refundCents": 4250, "terms": "half", "deadlineMs": 1000})
    assert now["ok"] is False
    assert now["reason"] == "refund_changed"


def test_quote_fails_when_only_terms_changed() -> None:
    sent = build_money_quote({"totalCents": 26293, "refundCents": 8764, "terms": "free", "deadlineMs": 1000})
    now = check_money_quote(sent, {"totalCents": 26293, "refundCents": 8764, "terms": "half", "deadlineMs": 1000})
    assert now["ok"] is False
    assert now["reason"] == "terms_changed"


def test_quote_fails_when_deadline_changed() -> None:
    sent = build_money_quote({"totalCents": 1000, "refundCents": 1000, "terms": "free", "deadlineMs": 1000})
    now = check_money_quote(sent, {"totalCents": 1000, "refundCents": 1000, "terms": "free", "deadlineMs": 2000})
    assert now["ok"] is False
    assert now["reason"] == "deadline_changed"


def test_same_quote_check_twice_gives_same_answer() -> None:
    sent = build_money_quote({"totalCents": 4000, "refundCents": 4000, "terms": "free", "deadlineMs": 1000})
    first = check_money_quote(sent, {"totalCents": 6500, "refundCents": 6500, "terms": "free", "deadlineMs": 1000})
    second = check_money_quote(sent, {"totalCents": 6500, "refundCents": 6500, "terms": "free", "deadlineMs": 1000})
    assert first == second
    assert first["ok"] is False


async def test_two_quote_checks_at_once_agree() -> None:
    sent = build_money_quote({"totalCents": 30927, "refundCents": 3750, "terms": "half", "deadlineMs": 1000})
    answers = await asyncio.gather(
        *[asyncio.to_thread(check_money_quote, sent, {"totalCents": 30927, "refundCents": 0, "terms": "none", "deadlineMs": 1000}) for _ in range(2)]
    )
    assert answers[0] == answers[1]
    assert answers[0]["ok"] is False
    assert answers[0]["reason"] == "refund_changed"
