import httpx

from app.core import db
from app.domains.schedule.repo.sessions import SESSION_SELECT
from tests import world
from tests.api.people import on_the_phone


async def test_offered_spot_counts_outside_booked(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Offer")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    lesson = await world.lesson(teacher, kind="group", title="Full class", capacity=2, priceCents=4500, methods=["cash"], audience="all")
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    first = await world.player("First Booked")
    second = await world.player("Second Booked")
    await world.booked(first, srow["id"])
    made = await world.booked(second, srow["id"])
    await db.db.query("UPDATE bookings SET status = 'offered', offer_expires_at = now() + interval '1 hour' WHERE id = $1", [made["booking"]["id"]])
    answer = await api.get(f"/v1/coach/sessions/{srow['id']}", headers=await on_the_phone(teacher))
    assert answer.status_code == 200, answer.text[:300]
    body = answer.json()
    assert (body["seatsTaken"], body["offeredCount"]) == (2, 1)
    assert body["seatsText"] == "1 of 2 booked · 1 spot offered to the waitlist"


async def test_lapsed_offer_counts_nowhere(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Lapsed")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    lesson = await world.lesson(teacher, kind="group", title="Full class", capacity=2, priceCents=4500, methods=["cash"], audience="all")
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    first = await world.player("First Booked")
    second = await world.player("Second Booked")
    await world.booked(first, srow["id"])
    made = await world.booked(second, srow["id"])
    await db.db.query("UPDATE bookings SET status = 'offered', offer_expires_at = now() - interval '1 hour' WHERE id = $1", [made["booking"]["id"]])
    answer = await api.get(f"/v1/coach/sessions/{srow['id']}", headers=await on_the_phone(teacher))
    assert answer.status_code == 200, answer.text[:300]
    body = answer.json()
    assert (body["seatsTaken"], body.get("offeredCount", 0)) == (1, 0)
    assert body["seatsText"] == "1 of 2 booked"


async def test_lapsed_offer_excluded_from_count_unswept(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Unswept")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    lesson = await world.lesson(teacher, kind="group", title="Full class", capacity=2, priceCents=4500, methods=["cash"], audience="all")
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    first = await world.player("First Booked")
    second = await world.player("Second Booked")
    await world.booked(first, srow["id"])
    made = await world.booked(second, srow["id"])
    await db.db.query("UPDATE bookings SET status = 'offered', offer_expires_at = now() - interval '1 hour' WHERE id = $1", [made["booking"]["id"]])
    [row] = await db.db.query(f"{SESSION_SELECT} WHERE s.id = $1", [srow["id"]])
    assert (row["seatsTaken"], row["offeredCount"]) == (1, 0)
