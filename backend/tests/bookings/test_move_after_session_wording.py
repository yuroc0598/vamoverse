from datetime import UTC, datetime, timedelta

from app.core import clock, db
from app.domains.bookings.service.move_loader import CardLoader
from app.domains.bookings.service.move_money import if_accepts_for


async def _tail(card_timing: str | None) -> str:
    loader = CardLoader(rules={"b": {"cancelWindowHours": 24, "lateCancelFeePct": 0, "noShowFeePct": 0}})
    booking = {"id": "b", "priceCents": 9000, "cardTiming": card_timing}
    session = {"timezone": "UTC"}
    soon = datetime.now(UTC) + timedelta(days=2)
    out = await if_accepts_for(db.db, booking, session, {"freeCancelUntil": soon, "chargeAt": soon, "chargedAtOnce": False}, ["time"], "lesson", loader)
    assert out is not None
    return out["short"]


async def _until(days: int) -> tuple[str, str]:
    loader = CardLoader(rules={"b": {"cancelWindowHours": 24, "lateCancelFeePct": 50, "noShowFeePct": 0}})
    at = datetime(2026, 12, 14, 9, 0, tzinfo=UTC)
    clock.pin(at - timedelta(days=days, hours=1))
    try:
        terms = {"freeCancelUntil": at, "chargeAt": None, "chargedAtOnce": False}
        out = await if_accepts_for(db.db, {"id": "b", "priceCents": 9000}, {"timezone": "UTC"}, terms, ["time"], "class", loader)
    finally:
        clock.pin(None)
    assert out is not None
    return out["short"], out["long"]


async def test_a_deadline_a_week_ahead_names_its_date(database: db.Db) -> None:
    dated = "If the class moves: free to cancel until Mon, Dec 14 at 9 AM."
    assert await _until(6) == ("If the class moves: free to cancel until Mon 9 AM.", dated)
    assert await _until(7) == (dated, dated)
    assert await _until(14) == (dated, dated)


async def test_moved_lesson_names_after_session_charge(database: db.Db) -> None:
    assert (await _tail("after_session")).endswith("$93 is charged to your card after the lesson.")
    assert (await _tail("day_before")).endswith("$93 is charged to your card then.")
    assert (await _tail(None)).endswith("$93 is charged to your card then.")
