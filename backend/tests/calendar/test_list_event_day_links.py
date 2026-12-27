from __future__ import annotations

from typing import Any

from app.core import db
from app.domains.calendar.service.list import calendar_list
from tests import world


async def _coach() -> Any:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher


async def _camp(teacher: Any, **changes: Any) -> Any:
    return await world.camp(
        teacher,
        title="Winter Junior Camp",
        audience="all",
        methods=["cash"],
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
        options=[{"label": "Whole camp", "priceCents": 15000}],
        **changes,
    )


async def _day_ids(event_id: str) -> list[str]:
    rows = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    return [r["id"] for r in rows]


async def _camp_rows(teacher: Any) -> dict[str, dict]:
    seen = await calendar_list(db.db, teacher, from_=world.in_days(0), to=world.in_days(30))
    return {i["id"]: i for i in seen["items"] if i["id"].startswith("eventday:")}


async def test_three_camp_days_have_three_different_day_links(database: db.Db) -> None:
    teacher = await _coach()
    made = await _camp(teacher)
    await world.registered(await world.player("Noah Park"), made)
    event_id = made["event"]["id"]
    days = await _day_ids(event_id)
    assert len(days) == 3
    rows = await _camp_rows(teacher)
    paths = [rows[f"eventday:{did}"]["path"] for did in days]
    assert paths == [f"/events/{event_id}?day={did}" for did in days]


async def test_cancelled_camp_day_links_to_itself(database: db.Db) -> None:
    teacher = await _coach()
    made = await _camp(teacher)
    await world.registered(await world.player("Noah Park"), made)
    event_id = made["event"]["id"]
    days = await _day_ids(event_id)
    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE id = $1", [days[1]])
    rows = await _camp_rows(teacher)
    assert rows[f"eventday:{days[1]}"]["path"] == f"/events/{event_id}?day={days[1]}"


async def test_moved_camp_day_links_to_itself(database: db.Db) -> None:
    teacher = await _coach()
    made = await _camp(teacher)
    await world.registered(await world.player("Noah Park"), made)
    event_id = made["event"]["id"]
    days = await _day_ids(event_id)
    await db.db.query("UPDATE event_days SET starts_at = starts_at + interval '10 days', ends_at = ends_at + interval '10 days' WHERE id = $1", [days[0]])
    rows = await _camp_rows(teacher)
    assert rows[f"eventday:{days[0]}"]["path"] == f"/events/{event_id}?day={days[0]}"


async def test_tournament_day_links_to_itself(database: db.Db) -> None:
    teacher = await _coach()
    made = await world.camp(
        teacher,
        kind="match",
        title="Holiday Junior Open",
        audience="all",
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(2), "startTime": "09:00", "endTime": "12:00"},
        options=[{"label": "Girls 14s", "priceCents": 0, "division": {"format": "doubles", "gender": "open"}, "capacity": 16}],
    )
    await world.registered(await world.player("Tessa Tourney"), made)
    event_id = made["event"]["id"]
    [day] = await _day_ids(event_id)
    rows = await _camp_rows(teacher)
    assert rows[f"eventday:{day}"]["path"] == f"/events/{event_id}?day={day}"


async def test_lesson_link_has_no_day(database: db.Db) -> None:
    teacher = await _coach()
    player = await world.player("Maya Chen")
    private = await world.lesson(teacher, kind="private", capacity=1, title="Solo hour", startDate=world.in_days(2))
    [prow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [private["offering"]["id"]])
    await world.booked(player, prow["id"])
    seen = await calendar_list(db.db, teacher, from_=world.in_days(0), to=world.in_days(30))
    rows = {i["id"]: i for i in seen["items"] if i["id"].startswith("session:")}
    assert rows[f"session:{prow['id']}"]["path"] == f"/sessions/{prow['id']}"
