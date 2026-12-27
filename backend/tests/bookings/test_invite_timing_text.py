from __future__ import annotations

from app.core import db
from app.domains.bookings.coach_schemas import InvitePlayer
from app.domains.bookings.service import coach_sessions as coach_svc
from app.domains.bookings.service import invite_texts as invite_texts_svc
from app.domains.bookings.service.records import get_booking
from app.domains.schedule.service.sessions import require_session
from tests import world


async def _invited(teacher: dict, payer: dict, session_id: str) -> str:
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [payer["userId"]])
    placed = await coach_svc.invite_to_session(db.db, teacher["providerId"], session_id, InvitePlayer(player_id=me["id"]))
    return placed["bookingId"]


async def _texts(booking_id: str) -> dict:
    booking = await get_booking(db.db, booking_id)
    assert booking is not None
    session = await require_session(db.db, booking["sessionId"])
    texts = await invite_texts_svc.invite_texts(db.db, booking, session, {"all": "all", "one": "one"})
    return {o["method"]: o.get("timingText") for o in texts["invite"]["payOptions"]}


async def _coach() -> dict:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coach', zelle_contact = 'z@x.co', safety_status = 'verified' WHERE id = $1", [teacher["providerId"]]
    )
    return teacher


async def _client(teacher: dict, payer: dict) -> None:
    feeder = await world.lesson(teacher, kind="group", capacity=40, startDate=world.in_days(9))
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [feeder["offering"]["id"]])
    await world.booked(payer, row["id"], method="venmo")


async def test_invite_timing_text_per_way_single(database: db.Db) -> None:
    teacher = await _coach()
    payer = await world.player("Ivy Invite")
    await _client(teacher, payer)
    solo = await world.lesson(teacher, kind="group", capacity=8, priceCents=4000, methods=["venmo", "zelle", "cash"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [solo["offering"]["id"]])
    got = await _texts(await _invited(teacher, payer, session["id"]))
    assert got["venmo"] == "Pay Alex before each lesson."
    assert got["zelle"] == "Pay Alex before each lesson."
    assert got["cash"] == "Pay at court."


async def test_invite_timing_text_per_way_series(database: db.Db) -> None:
    teacher = await _coach()
    payer = await world.player("Seri Sequential")
    await _client(teacher, payer)
    group = await world.lesson(
        teacher,
        kind="group",
        capacity=8,
        priceCents=4000,
        methods=["venmo", "zelle", "cash"],
        startDate=world.in_days(2),
        repeatWeekdays=[world.weekday_in(2)],
        end_date=world.in_days(9),
    )
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    assert len(rows) == 2
    first = await _invited(teacher, payer, rows[0]["id"])
    await _invited(teacher, payer, rows[1]["id"])
    got = await _texts(first)
    assert got["venmo"] == "Pay Alex before each lesson."
    assert got["zelle"] == "Pay Alex before each lesson."
    assert got["cash"] == "Pay at court."
