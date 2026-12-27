from __future__ import annotations

from datetime import timedelta
from typing import Any

from app.core import clock
from app.domains.bookings.service.eligibility import check_eligibility
from app.domains.bookings.service.terms import cancellation_terms


def _late_session() -> tuple[Any, int]:
    start = clock.business_now() + timedelta(hours=5)
    session: Any = {
        "startsAt": start,
        "cancelWindowHours": 24,
        "lateCancelFeePct": 50,
        "providerName": "Alex Rivera",
        "timezone": "America/Los_Angeles",
    }
    return session, clock.ms(start) - 3_600_000


def test_cancel_rule_zero_fee_share_keeps_no_card_fee():
    session, now = _late_session()
    booking: Any = {
        "status": "confirmed",
        "paymentStatus": "paid",
        "payMethod": "card",
        "priceCents": 6000,
        "feeShareCents": 0,
        "movedByCoach": False,
    }
    terms = cancellation_terms(booking, session, now, by_provider=False)
    assert terms["refundCents"] == 3000
    assert terms["rule"] == "It’s less than 24 hours away, so it can’t be cancelled for free. You get $30 back of $60."
    assert terms["summary"] == "Late cancellation: $30 back (50% fee)."


def test_cancel_rule_missing_fee_share_keeps_card_fee():
    session, now = _late_session()
    booking: Any = {
        "status": "confirmed",
        "paymentStatus": "paid",
        "payMethod": "card",
        "priceCents": 6000,
        "feeShareCents": None,
        "movedByCoach": False,
    }
    terms = cancellation_terms(booking, session, now, by_provider=False)
    assert terms["refundCents"] == 3000
    assert terms["rule"] == "It’s less than 24 hours away, so it can’t be cancelled for free. You get $30 back of $62.11; the $2.11 card fee is kept."
    assert terms["summary"] == "Late cancellation: $30 back (50% fee). The $2.11 card fee isn’t given back."


def test_mixed_doubles_seat_cap_rounds_up():
    session: Any = {"capacity": 5, "discipline": "mixed_doubles", "audience": "adults", "levelSystem": None, "levelTiers": None}
    player: Any = {"guardianUserId": None, "gender": "male"}
    assert check_eligibility(session, player, 3) == {"ok": False, "reason": "The men’s spots in this mixed session are full."}
    assert check_eligibility(session, player, 2) == {"ok": True, "needsApproval": False}


def test_doubles_formats_and_fallback_ratings():
    base: Any = {"audience": "adults", "levelSystem": None, "levelTiers": None, "capacity": 4}
    mens: Any = {**base, "discipline": "mens_doubles"}
    womens: Any = {**base, "discipline": "womens_doubles"}
    woman: Any = {"guardianUserId": None, "gender": "female"}
    unknown: Any = {"guardianUserId": None, "gender": None}
    assert check_eligibility(mens, woman) == {"ok": False, "reason": "This is a men’s session."}
    assert check_eligibility(womens, woman) == {"ok": True, "needsApproval": False}
    assert check_eligibility(mens, unknown) == {
        "ok": False,
        "reason": "Add your gender in your profile to join men’s, women’s, or mixed sessions.",
    }
    utr: Any = {"audience": "adults", "levelSystem": "utr", "levelTiers": None, "levelMin": 5, "levelMax": 8, "capacity": 4, "discipline": "mens_doubles"}
    doubles_fallback: Any = {"guardianUserId": None, "gender": "male", "utrSingles": None, "utrDoubles": 7}
    singles_star: Any = {"guardianUserId": None, "gender": "male", "utrSingles": 9, "utrDoubles": None}
    assert check_eligibility(utr, doubles_fallback) == {"ok": True, "needsApproval": False}
    assert check_eligibility(utr, singles_star) == {
        "ok": True,
        "needsApproval": True,
        "reason": "Your UTR 9 is outside this lesson’s range, so the coach will confirm your spot.",
    }
    wtn: Any = {"audience": "adults", "levelSystem": "wtn", "levelTiers": None, "levelMin": 20, "levelMax": 30, "capacity": 4, "discipline": None}
    mid: Any = {"guardianUserId": None, "gender": None, "wtn": 25}
    assert check_eligibility(wtn, mid) == {"ok": True, "needsApproval": False}


def test_free_until_rule_names_the_hour_near_and_the_date_far():
    booking: Any = {"status": "confirmed", "paymentStatus": "due", "payMethod": "cash", "priceCents": 4000, "movedByCoach": False}
    base = {"cancelWindowHours": 24, "lateCancelFeePct": 50, "providerName": "Alex Rivera", "timezone": "America/Los_Angeles"}
    near_start = clock.business_now() + timedelta(days=2)
    near: Any = {**base, "startsAt": near_start}
    near_rule = cancellation_terms(booking, near, clock.ms(clock.business_now()), by_provider=False)["rule"]
    assert near_rule.startswith("Free to cancel until ")
    assert " at " not in near_rule and ":00" not in near_rule
    far_start = clock.business_now() + timedelta(days=9)
    far: Any = {**base, "startsAt": far_start}
    far_rule = cancellation_terms(booking, far, clock.ms(clock.business_now()), by_provider=False)["rule"]
    assert far_rule.startswith("Free to cancel until ")
    assert " at " in far_rule and ":00" not in far_rule


def test_hitting_names_the_session_not_the_lesson():
    session, now = _late_session()
    hitting: Any = {**session, "kind": "hitting"}
    credit: Any = {"status": "confirmed", "paymentStatus": "credit", "payMethod": None, "priceCents": 6000, "movedByCoach": False}
    assert cancellation_terms(credit, hitting, now, by_provider=False)["rule"] == "It’s less than 24 hours away, so it uses one session from your package."
    assert cancellation_terms(credit, session, now, by_provider=False)["rule"] == "It’s less than 24 hours away, so it uses one lesson from your package."
