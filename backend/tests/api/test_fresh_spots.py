import httpx

from app.api import deps
from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.operations import all_routes

COUNTS_SEATS = """admitBooking admitRegistration cancelSessionPreview getBooking getCalendar getCoachDays getCoachSession getCoachWeeks getEvent
    getHostedEvent getOffering getRegistration getRoster getSession listBookings listEventRegistrations listRegistrations listTodo
    previewCancelDay previewCancelLessonsDay previewDeclineRegistrationInvite removeBookingPreview"""


def test_whatever_counts_seats_first_gives_back_the_ones_nobody_paid_for() -> None:
    assert {name for name, found in all_routes().items() if deps.FRESH_SPOTS in found.dependencies} == set(COUNTS_SEATS.split())


async def test_a_person_who_never_paid_is_not_told_that_the_day_is_off(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, player = await world.coach(), await world.player()
    await database.query("UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [coach["providerId"]])
    day = world.in_days(3)
    lesson = await world.lesson(coach, priceCents=4000, methods=["card"], startDate=day)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await world.booked(player, session["id"], method="card")
    await database.query("UPDATE bookings SET hold_expires_at = now() - interval '1 hour' WHERE status = 'held'")
    phone = await on_the_phone(coach)
    seen = (await api.get(f"/v1/coach/days/{day}/cancel-preview", headers=phone)).json()
    assert (seen["told"], seen["items"][0]["namesText"]) == (0, "No one booked")
    wish = {"reason": "Rain", "version": seen["version"]}
    done = await api.post(f"/v1/coach/days/{day}/cancel", headers={**phone, "Idempotency-Key": "the-day-is-off"}, json=wish)
    assert done.json() == {"lessons": 1, "campDays": 0, "notified": 0, "message": "Cancelled 1 lesson."}
    assert await database.query("SELECT kind FROM notifications WHERE user_id = $1", [player["userId"]]) == [{"kind": "booking.expired"}]
