from datetime import timedelta

from app.core import clock, db
from app.core.ids import new_id
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service import booking as booking_svc
from tests import world


async def test_weekly_books_the_whole_picked_day(database: db.Db) -> None:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    junior = await world.junior(parent, "Noah", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    start = (clock.now() + timedelta(days=2)).date()
    group = await world.lesson(
        teacher,
        audience="all",
        capacity=8,
        priceCents=4000,
        methods=["cash"],
        startDate=start.isoformat(),
        startTime="18:00",
        repeatWeekdays=[start.weekday()],
    )
    offering_id = group["offering"]["id"]
    rows = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    assert len(rows) >= 3
    first = rows[0]
    evening = new_id("ses")
    await db.db.query(
        "INSERT INTO sessions (id, offering_id, provider_id, starts_at, ends_at, capacity, price_cents, status)"
        " SELECT $1, offering_id, provider_id, starts_at + interval '2 hours', ends_at + interval '2 hours', capacity, price_cents, status"
        " FROM sessions WHERE id = $2",
        [evening, first["id"]],
    )
    until = rows[2]["starts_at"].date().isoformat()
    done = await booking_svc.book(
        db.db,
        parent,
        NewBooking.model_validate({"sessionId": evening, "playerIds": [junior["id"]], "method": "cash", "repeat": {"untilDate": until}}),
        new_id("ord"),
    )
    assert sorted(b["sessionId"] for b in done["bookings"]) == sorted([first["id"], evening, rows[1]["id"], rows[2]["id"]])
    assert sum(b["priceCents"] for b in done["bookings"]) == 16000
    assert sorted(s["id"] for s in done["sessions"]) == sorted([first["id"], evening, rows[1]["id"], rows[2]["id"]])
    by_id = {s["id"]: s for s in done["sessions"]}
    assert (by_id[first["id"]]["priceCents"], by_id[evening]["startsAt"] > by_id[first["id"]]["startsAt"]) == (4000, True)
