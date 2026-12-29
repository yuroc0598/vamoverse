from datetime import datetime, timedelta

import httpx

from app.core import db as _db
from app.domains.bookings.service.owed import enqueue_payment_reminders
from app.shared.time import add_days, zoned_parts, zoned_to_utc
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def _owed(api: httpx.AsyncClient, ended_days_ago: int = 2) -> tuple[dict, dict, str]:
    teacher = await money.coach()
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"], audience="all")
    session = (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]
    person = await world.player("Pat Parent")
    made = await world.booked(person, session["id"], method="venmo")
    bid = made["booking"]["id"]
    await _db.db.query(
        "UPDATE sessions SET ends_at = now() - make_interval(days => $1), starts_at = now() - make_interval(days => $1) - interval '1 hour' WHERE id = $2",
        [ended_days_ago, session["id"]],
    )
    [ends] = await _db.db.query("SELECT ends_at FROM sessions WHERE id = $1", [session["id"]])
    return teacher, person, bid, ends["ends_at"]


def _at(ends_at: datetime, days_after_end: float, hour: int = 9) -> datetime:

    end_date = str(zoned_parts(ends_at, "America/Los_Angeles")["date"])
    base = zoned_to_utc(add_days(end_date, int(days_after_end)), "09:00", "America/Los_Angeles")
    return base + timedelta(hours=hour - 9, minutes=int((days_after_end % 1) * 1440))


async def _sent_count(bid: str) -> int:
    [row] = await _db.db.query("SELECT count(*)::int AS n FROM notifications WHERE kind = 'payment.reminder' AND link LIKE $1", [f"/b/{bid}%"])
    return row["n"]


async def test_auto_steps_go_once_each(api: httpx.AsyncClient) -> None:
    _, _, bid, ends_at = await _owed(api)
    assert await enqueue_payment_reminders(_db.db, _at(ends_at, 1)) == 1
    assert await _sent_count(bid) == 1
    assert await enqueue_payment_reminders(_db.db, _at(ends_at, 1, 10)) == 0
    assert await enqueue_payment_reminders(_db.db, _at(ends_at, 3)) == 1
    assert await _sent_count(bid) == 2
    assert await enqueue_payment_reminders(_db.db, _at(ends_at, 7)) == 1
    assert await _sent_count(bid) == 3
    assert await enqueue_payment_reminders(_db.db, _at(ends_at, 30)) == 0


async def test_missed_run_catches_up_once(api: httpx.AsyncClient) -> None:
    _, _, bid, ends_at = await _owed(api, ended_days_ago=5)
    assert await enqueue_payment_reminders(_db.db, _at(ends_at, 5)) == 1
    assert await _sent_count(bid) == 1
    assert await enqueue_payment_reminders(_db.db, _at(ends_at, 7.5)) == 1
    assert await _sent_count(bid) == 2


async def test_manual_reminder_skips_auto_for_a_day(api: httpx.AsyncClient) -> None:
    teacher, _person, bid, ends_at = await _owed(api)
    manual = await api.post("/v1/coach/money/reminders", headers=keyed(await on_the_phone(teacher)), json={"bookingId": bid})
    assert manual.status_code == 200, manual.text[:200]
    assert await enqueue_payment_reminders(_db.db, _at(ends_at, 1)) == 0
    assert await _sent_count(bid) == 1


async def test_paid_and_waived_stop_auto(api: httpx.AsyncClient) -> None:
    teacher, _person, bid, ends_at = await _owed(api)
    marked = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=keyed(await on_the_phone(teacher)), json={})
    assert marked.status_code == 200, marked.text[:200]
    assert await enqueue_payment_reminders(_db.db, _at(ends_at, 3)) == 0
    assert await _sent_count(bid) == 0
