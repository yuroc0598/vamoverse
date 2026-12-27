from __future__ import annotations

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from app.core import clock, db
from app.domains.availability.service.slot_quote import slot_quote
from app.domains.availability.service.slot_token import sign_slot
from app.domains.bookings.service import request_cards as cards_svc
from app.domains.bookings.service.quote_terms import pay_terms_sentences
from tests import world

TZ = "America/Los_Angeles"
STARTS = datetime(2026, 12, 2, 15, 0, tzinfo=ZoneInfo(TZ))
FREE_NOW = clock.ms(datetime(2026, 11, 30, 15, 0, tzinfo=ZoneInfo(TZ)))
LATE_NOW = clock.ms(datetime(2026, 12, 2, 8, 0, tzinfo=ZoneInfo(TZ)))
METHODS = ["card", "venmo", "zelle", "cash"]


def _terms(price: int, fee_pct: int, timing: str | None, late: bool, kind: str | None = None) -> dict:
    return pay_terms_sentences(
        {
            "priceCents": price,
            "windowHours": 24,
            "feePct": fee_pct,
            "startsAt": STARTS,
            "nowMs": LATE_NOW if late else FREE_NOW,
            "cardTiming": timing,
            "coachName": "Alex Rivera",
            "timeZone": TZ,
            "methods": METHODS,
            "kind": kind,
        }
    )


def test_free_half_card_charged_when_free_ends() -> None:
    s = _terms(9000, 50, "day_before", False)["sentences"]
    assert s["card"] == (
        "Free to cancel until 24 hours before. Your card is charged Tue, Dec 1 at 3 PM, when free cancelling ends."
        " If you cancel later, the late fee is $45, half the price. The $3 card fee isn’t given back."
    )


def test_free_full_card_charged_when_free_ends() -> None:
    s = _terms(9000, 100, "day_before", False)["sentences"]
    assert s["card"] == (
        "Free to cancel until 24 hours before. Your card is charged Tue, Dec 1 at 3 PM, when free cancelling ends."
        " If you cancel later, the late fee is $90, the full price. The $3 card fee isn’t given back."
    )


def test_free_half_card_charged_now() -> None:
    s = _terms(9000, 50, "at_booking", False)["sentences"]
    assert s["card"] == (
        "Free to cancel until 24 hours before. Your card is charged now."
        " If you cancel later, the late fee is $45, half the price. The $3 card fee isn’t given back."
    )


def test_free_half_direct_and_cash() -> None:
    s = _terms(9000, 50, "at_booking", False)["sentences"]
    assert s["venmo"] == (
        "Free to cancel until 24 hours before. Cancel by then and Alex pays you back. If you cancel later, the late fee is $45, half the price."
    )
    assert s["zelle"] == s["venmo"]
    assert s["cash"] == "Free to cancel until 24 hours before. If you cancel later, you still owe $45, half the price."


def test_late_half_all_ways() -> None:
    s = _terms(4000, 50, "at_booking", True)["sentences"]
    lead = "It’s less than 24 hours away, so it can’t be cancelled for free."
    assert s["card"] == f"{lead} Your card is charged now. If you cancel: $20 late fee, $20 back. The $1.51 card fee isn’t given back."
    assert s["venmo"] == f"{lead} If you cancel: $20 late fee, Alex sends $20 back."
    assert s["cash"] == f"{lead} If you cancel, you still owe $20."


def test_late_full_nothing_back() -> None:
    s = _terms(4000, 100, "at_booking", True)["sentences"]
    lead = "It’s less than 24 hours away, so it can’t be cancelled for free."
    assert s["card"] == f"{lead} Your card is charged now. If you cancel: $40 late fee, nothing back. The $1.51 card fee isn’t given back."
    assert s["venmo"] == f"{lead} If you cancel: $40 late fee, nothing back."
    assert s["cash"] == f"{lead} If you cancel, you still owe $40."


def test_no_fee_all_ways() -> None:
    s = _terms(9000, 0, "at_booking", False)["sentences"]
    assert s["card"] == "Free to cancel until it starts. Your card is charged now."
    assert s["venmo"] == "Free to cancel until it starts. Cancel by then and Alex pays you back."
    assert s["cash"] == "Free to cancel until it starts."


def test_no_fee_card_charged_later() -> None:
    s = _terms(9000, 0, "day_before", False)["sentences"]
    assert s["card"] == "Free to cancel until it starts. Your card is charged Tue, Dec 1 at 3 PM."


def test_card_charged_after_lesson() -> None:
    s = _terms(9000, 50, "after_session", False)["sentences"]
    assert s["card"] == "Nothing is charged now. $93 is charged after the lesson."


def test_prepaid_sentence_all_cases() -> None:
    assert _terms(9000, 50, "at_booking", False, "private")["sentences"]["prepaid"] == (
        "Free to cancel until 24 hours before. Cancel by then and you get the prepaid lesson back. If you cancel later, it’s used up."
    )
    assert _terms(9000, 50, "at_booking", True, "private")["sentences"]["prepaid"] == (
        "It’s less than 24 hours away, so it can’t be cancelled for free. It uses one prepaid lesson now. If you cancel, it isn’t given back."
    )
    assert _terms(9000, 0, "at_booking", False, "private")["sentences"]["prepaid"] == (
        "Free to cancel until it starts. Cancel by then and you get the prepaid lesson back."
    )
    assert "prepaid session" in _terms(9000, 50, "at_booking", False, "hitting")["sentences"]["prepaid"]
    assert "prepaid" not in _terms(9000, 50, "at_booking", False)["sentences"]
    assert "prepaid" not in _terms(9000, 50, "at_booking", False, "group")["sentences"]


def test_terms_values_beside_the_sentences() -> None:
    t = _terms(9000, 50, "day_before", False)
    assert (t["cancelWindowHours"], t["lateCancelFeePct"]) == (24, 50)
    assert t["chargeAt"] == clock.from_ms(clock.ms(STARTS) - 24 * 3_600_000)
    assert _terms(9000, 50, "at_booking", False)["chargeAt"] is None
    assert _terms(9000, 50, "day_before", True)["chargeAt"] is None


async def _coach() -> dict:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_test_w1_qt', charges_enabled = true,"
        " venmo_handle = 'coach', zelle_contact = 'coach@example.com', cancel_window_hours = 24, late_cancel_fee_pct = 50 WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def test_slot_quote_carries_terms(database: db.Db) -> None:
    teacher = await _coach()
    start = datetime.now(tz=ZoneInfo(TZ)).replace(microsecond=0) + timedelta(days=3)
    end = start + timedelta(hours=1)
    token = sign_slot({"p": teacher["providerId"], "r": "private", "s": start.isoformat(), "e": end.isoformat(), "c": None, "$": 9000, "m": 60})
    quote = await slot_quote(db.db, None, token)
    assert quote["terms"]["cancelWindowHours"] == 24
    assert quote["terms"]["lateCancelFeePct"] == 50
    assert "Free to cancel until 24 hours before." in quote["terms"]["sentences"]["venmo"]


async def test_join_quote_carries_terms(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, capacity=8, priceCents=9000, methods=["card", "venmo", "cash"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    payer = await world.player("Terms Tess")
    quote = await cards_svc.read_join_quote(db.db, session["id"], payer["playerId"])
    assert quote["terms"]["cancelWindowHours"] == 24
    assert quote["terms"]["lateCancelFeePct"] == 50
    assert "late fee is $45, half the price" in quote["terms"]["sentences"]["card"]
