import httpx
import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.schedule.service.day_cancel import cancel_provider_day, preview_day_cancel
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed

METHODS = ["venmo", "zelle", "cash"]


async def _paid_day(api: httpx.AsyncClient, teacher: dict, coach: dict[str, str], round: int) -> str:
    lesson = await world.lesson(
        teacher,
        kind="group",
        capacity=8,
        priceCents=2500,
        methods=METHODS,
        audience="adults",
        startDate=world.in_days(2 + round),
        startTime="10:00",
        durationMinutes=60,
    )
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    for n, method in enumerate(METHODS):
        payer = await world.player(f"Paid Pat {n} {round}")
        made = await world.booked(payer, row["id"], method=method)
        paid = await api.post(f"/v1/coach/bookings/{made['booking']['id']}/mark-paid", headers=keyed(coach), json={"method": method})
        assert paid.status_code == 200, paid.text[:300]
    return world.in_days(2 + round)


async def test_day_preview_lists_sessions_in_time_order_with_times(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET timezone = 'America/New_York' WHERE id = $1", [teacher["providerId"]])
    for title, at in (("Evening Social", "14:00"), ("Morning Clinic", "09:00")):
        await world.lesson(teacher, kind="group", capacity=8, title=title, startDate=world.in_days(2), startTime=at, durationMinutes=60)
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], world.in_days(2))
    assert preview["sessionsText"] == "Morning Clinic at 9 AM and Evening Social at 2 PM"


async def test_day_cancel_with_three_direct_refunds_goes_through_first_time(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    coach = await on_the_phone(teacher)
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis', zelle_contact = 'alex@example.com' WHERE id = $1", [teacher["providerId"]])
    for round in range(10):
        date = await _paid_day(api, teacher, coach, round)
        preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], date)
        assert len(preview["directRefunds"]) == 3
        done = await cancel_provider_day(db.db, teacher["providerId"], teacher["userId"], date, None, {"version": preview["version"], "reasonKey": "weather"})
        assert (done["lessons"], done["notified"]) == (1, 3)


async def test_day_cancel_refuses_when_somebody_pays_after_the_preview(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    coach = await on_the_phone(teacher)
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    lesson = await world.lesson(
        teacher,
        kind="group",
        capacity=8,
        priceCents=2500,
        methods=["venmo", "cash"],
        audience="adults",
        startDate=world.in_days(2),
        startTime="10:00",
        durationMinutes=60,
    )
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    first = await world.player("Paid Pat")
    made = await world.booked(first, row["id"], method="venmo")
    paid = await api.post(f"/v1/coach/bookings/{made['booking']['id']}/mark-paid", headers=keyed(coach), json={"method": "venmo"})
    assert paid.status_code == 200, paid.text[:300]
    second = await world.player("Due Dan")
    owed = await world.booked(second, row["id"], method="cash")
    date = world.in_days(2)
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], date)
    late = await api.post(f"/v1/coach/bookings/{owed['booking']['id']}/mark-paid", headers=keyed(coach), json={"method": "cash"})
    assert late.status_code == 200, late.text[:300]
    with pytest.raises(AppError) as stale:
        await cancel_provider_day(db.db, teacher["providerId"], teacher["userId"], date, None, {"version": preview["version"], "reasonKey": "weather"})
    assert stale.value.reason == "version_changed"
    assert len(stale.value.details["preview"]["directRefunds"]) == 2
    done = await cancel_provider_day(
        db.db, teacher["providerId"], teacher["userId"], date, None, {"version": stale.value.details["preview"]["version"], "reasonKey": "weather"}
    )
    assert (done["lessons"], done["notified"]) == (1, 2)
