from datetime import date

from app.core import db
from app.domains.accounts.service.players import get_player
from app.domains.bookings.service import placing as placing_svc
from app.domains.schedule.service.sessions import require_session
from tests import world


async def test_add_to_priced_series_builds_notice(database: db.Db) -> None:
    teacher = await world.coach("Series Sam")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach' WHERE id = $1", [teacher["providerId"]])
    start = world.in_days(2)
    group = await world.lesson(
        teacher, kind="group", capacity=20, priceCents=4000, methods=["venmo"], startDate=start, repeatWeekdays=[date.fromisoformat(start).isoweekday() % 7]
    )
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [group["offering"]["id"]])
    assert len(rows) >= 2
    payer = await world.player("Added Ann")
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [payer["userId"]])
    player = await get_player(db.db, row["id"])
    first = await require_session(db.db, rows[0]["id"])
    out = await placing_svc.add_player_to_sessions(db.db, first, dict(player), payer["userId"], rows[0]["id"], True)
    assert out["added"] == len(rows)
    [told] = await db.db.query("SELECT kind, title, body FROM notifications WHERE user_id = $1", [payer["userId"]])
    assert told["kind"] == "booking.invited"
    assert told["title"].startswith(f"Series Sam added you to {len(rows)} group lessons (")
    assert told["body"] == f"$40 each. Confirm all {len(rows)} lessons."
