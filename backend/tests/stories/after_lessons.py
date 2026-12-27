from app.core import db
from app.domains.bookings.service.attendance import complete_sessions
from app.domains.bookings.service.settling import charge_day_before
from app.domains.settlement.service.settlement import run_effects, run_payment_jobs

SESSIONS = "SELECT DISTINCT s.id, s.starts_at FROM sessions s JOIN bookings b ON b.session_id = s.id WHERE b.id = ANY($1) ORDER BY s.starts_at, s.id"
MOVE = "UPDATE sessions SET starts_at = now() + make_interval(hours => $2), ends_at = now() + make_interval(hours => $2 + 1) WHERE id = $1"


async def _jobs() -> None:
    await run_effects(db.db, await charge_day_before(db.db))
    await run_effects(db.db, await complete_sessions(db.db))
    await run_effects(db.db, await run_payment_jobs(db.db))


async def charged_after_the_lessons(booking_ids: list[str]) -> list[tuple[str, int]]:
    sessions = [row["id"] for row in await db.db.query(SESSIONS, [booking_ids])]
    for first_hour in (4, -90):
        for place, session_id in enumerate(sessions):
            await db.db.query(MOVE, [session_id, first_hour + 2 * place])
        await _jobs()
        await _jobs()
    left = await db.db.query("SELECT 1 FROM sessions WHERE id = ANY($1) AND status = 'scheduled'", [sessions])
    assert left == []
    rows = await db.db.query("SELECT booking_id, amount_cents FROM payments WHERE purpose <> 'card_setup' AND status <> 'canceled' ORDER BY booking_id")
    return [(row["booking_id"], row["amount_cents"]) for row in rows]
