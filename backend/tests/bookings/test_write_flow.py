from __future__ import annotations

from uuid import uuid4

from app.core import db
from app.domains.bookings.coach_schemas import AddPlayer
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service import booking as booking_svc
from app.domains.bookings.service import coach_sessions as coach_sessions_svc
from tests import world


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def test_coach_books_player_into_free_private_lesson(database: db.Db) -> None:
    teacher = await world.coach()
    payer = await world.player()
    group = await world.lesson(teacher)
    assert payer["userId"] is not None
    await booking_svc.book(db.db, payer, NewBooking(session_id=await _session_id(group["offering"]["id"])), uuid4().hex)
    private = await world.lesson(teacher, kind="private", capacity=1, priceCents=0, methods=[], startTime="19:30")
    assert teacher["providerId"] is not None
    placed = await coach_sessions_svc.add_player_to_session(
        db.db, teacher["providerId"], await _session_id(private["offering"]["id"]), AddPlayer(player_id=payer["playerId"], all_future=False)
    )
    assert placed["results"][0]["status"] == "invited"
    [note] = await db.db.query(
        "SELECT kind, title, body FROM notifications WHERE user_id = $1 AND kind = 'booking.invited' ORDER BY created_at DESC LIMIT 1",
        [payer["userId"]],
    )
    assert note["title"].startswith(f"{teacher['displayName']} added you to a ")
    assert note["body"].endswith(" to keep the spot.")
