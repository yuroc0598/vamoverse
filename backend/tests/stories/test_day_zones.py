from datetime import UTC, datetime, timedelta

import httpx
import pytest

from app.core import clock, db
from app.domains.students.service.student_page import get_student
from app.domains.students.service.student_rows import camp_rows
from tests import world
from tests.api.people import on_the_phone


@pytest.mark.parametrize(("hour", "over"), [(19, False), (23, False), (24, True)])
async def test_a_camp_runs_until_midnight_where_it_takes_place(hour: int, over: bool) -> None:
    clock.pin(datetime(2026, 12, 23, 8, tzinfo=UTC) + timedelta(hours=hour))
    try:
        [row] = camp_rows(
            [
                {
                    "eventId": "evt_1",
                    "registrationId": "reg_1",
                    "title": "Winter Junior Camp",
                    "kind": "camp",
                    "startDate": "2026-12-21",
                    "endDate": "2026-12-23",
                    "schedEndDate": "2026-12-23",
                    "timezone": "America/Los_Angeles",
                    "eventStatus": "published",
                    "status": "confirmed",
                }
            ]
        )
        assert row["over"] is over
    finally:
        clock.pin(None)


async def test_a_child_turns_a_year_older_at_the_coachs_midnight(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, parent = await world.coach("Alex Rivera"), await world.player("Dave Kim")
    kid = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    lesson = await world.lesson(coach, kind="group", capacity=4, priceCents=500, methods=["cash"], audience="juniors", startDate=world.in_days(3))
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    phone = await on_the_phone(parent)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    made = await api.post(
        "/v1/bookings", headers={**phone, "Idempotency-Key": "age-once"}, json={"sessionId": session["id"], "playerIds": [kid["id"]], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:300]
    ages = []
    for at in (datetime(2027, 1, 1, 5, tzinfo=UTC), datetime(2027, 1, 1, 9, tzinfo=UTC)):
        clock.pin(at)
        try:
            page = await get_student(db.db, coach["providerId"], kid["id"])
            ages.append(page["ageText"])
        finally:
            clock.pin(None)
    assert ages == ["Age 11", "Age 12"]
