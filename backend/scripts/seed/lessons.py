from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from app.core import db
from app.shared.time import days_from_today, weekday_of
from app.shared.time_base import add_days
from scripts.seed.shared import call, checkout_id, simulate_checkout

FORGET_BOOKING_NOTICES = (
    "DELETE FROM notifications WHERE kind IN ('booking.new','booking.confirmed','booking.invited')"
    " AND (link LIKE '%' || $1 || '%' OR EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = $1"
    " AND notifications.link LIKE '%' || b.id || '%'))"
)
FORGET_BOOKING_MESSAGES = "DELETE FROM messages WHERE subject_type = 'booking' AND subject_id IN (SELECT id FROM bookings WHERE session_id = $1)"
FIRST_SESSION = "SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1"
FIRST_TWO_SESSIONS = "SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 2"
LAST_MONTH = "date_trunc('month', now() AT TIME ZONE 'America/Los_Angeles') - interval '20 days'"
BACKDATE_PAYMENT = (
    "UPDATE payments SET created_at = ({month}) AT TIME ZONE 'America/Los_Angeles',"
    " paid_at = ({month}) AT TIME ZONE 'America/Los_Angeles' WHERE booking_id = $1"
)
BACKDATE_REFUND = (
    "UPDATE payment_refunds SET refunded_at = ({month} + interval '2 days') AT TIME ZONE 'America/Los_Angeles'"
    " WHERE payment_id IN (SELECT id FROM payments WHERE booking_id = $1)"
)
SHIFT_SESSION_A_WEEK_EARLIER = (
    "UPDATE sessions SET starts_at = ($2::timestamptz AT TIME ZONE $4 - interval '7 days') AT TIME ZONE $4,"
    " ends_at = ($3::timestamptz AT TIME ZONE $4 - interval '7 days') AT TIME ZONE $4 WHERE id = $1"
)
LAST_SESSION = "SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at DESC LIMIT 1"
PRIVATE_DAY = "UPDATE sessions SET starts_at = {start}, ends_at = {end} WHERE id = $1"
MARK_BOOKING_FAILED = (
    "UPDATE bookings SET status = 'attended', payment_status = 'failed',"
    " charge_failed_at = (SELECT ends_at FROM sessions WHERE id = $2), updated_at = now() WHERE id = $1"
)
JUNIOR_TWO_SESSIONS = (
    'SELECT s.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone FROM sessions s'
    " JOIN offerings o ON o.id = s.offering_id WHERE s.offering_id = $1 ORDER BY s.starts_at LIMIT 2"
)


def weekday_hours(days: list[int], start: str, end: str) -> list[dict[str, Any]]:
    return [{"weekday": d, "startTime": start, "endTime": end} for d in days]


def local_day(days: int, time: str) -> str:
    return f"((date_trunc('day', now() AT TIME ZONE 'America/Los_Angeles') + interval '{days} days' + time '{time}') AT TIME ZONE 'America/Los_Angeles')"


async def forget_notices(session_id: str) -> None:
    await db.db.query(
        FORGET_BOOKING_NOTICES,
        [session_id],
    )


async def forget_updates(session_id: str) -> None:
    await db.db.query(FORGET_BOOKING_MESSAGES, [session_id])


async def seed_lessons(state: dict[str, Any]) -> None:
    alex, sam, maya, sarah = (state[key] for key in ("alex", "sam", "maya", "sarah"))
    await call(
        alex,
        "updateCoachSettings",
        {
            "headline": "USPTA pro · adult doubles and junior development",
            "homeArea": "Fremont & San Jose",
            "ratePrivateCents": 9000,
            "rateSemiPrivateCents": 6000,
            "rateGroupCents": 4000,
            "cancelWindowHours": 24,
            "privateMinutes": 60,
        },
    )
    await call(
        sam,
        "updateCoachSettings",
        {"headline": "Former D1 player · consistent, heavy ball", "homeArea": "Fremont", "rateHittingCents": 6000, "hittingMinutes": 60},
    )
    await call(alex, "setHours", {"hours": weekday_hours([1, 2, 3, 4, 5], "15:00", "20:00") + weekday_hours([0, 6], "08:00", "13:00"), "gapMinutes": 15})
    await call(sam, "setHours", {"hours": weekday_hours([1, 3, 5], "07:00", "10:00") + weekday_hours([0, 6], "07:00", "12:00")})
    await call(alex, "updatePayMethods", {"takesCash": True})
    await call(sam, "updatePayMethods", {"takesCash": True})
    year = datetime.now(UTC).year
    await call(
        alex,
        "addCertification",
        {"name": "USPTA", "level": "Elite Professional", "yearEarned": 2016, "expiresOn": f"{year + 1}-12-31", "proofUrl": "https://example.com/uspta"},
    )
    await call(alex, "addCertification", {"name": "USTA High Performance", "yearEarned": 2020})
    await call(alex, "addCertification", {"name": "PTR", "level": "Professional", "yearEarned": 2012, "expiresOn": days_from_today(-40)})
    court = await call(
        alex,
        "addCourt",
        {
            "name": "Fremont Tennis Center",
            "address": "1801 Stevenson Blvd, Fremont, CA 94538",
            "bookingNote": "7 days ahead at 8 AM",
            "bookingUrl": "https://example.com/courts",
        },
    )
    clinic = await call(
        alex,
        "createOffering",
        {
            "holidays": "keep",
            "kind": "group",
            "title": "3.5 Doubles Clinic",
            "capacity": 8,
            "priceCents": 4000,
            "methods": ["card", "venmo", "zelle"],
            "acceptsCredits": True,
            "discipline": "doubles",
            "levelSystem": "ntrp",
            "levelMin": 3,
            "levelMax": 4,
            "courtId": court["id"],
            "startDate": days_from_today(1),
            "startTime": "18:30",
            "durationMinutes": 90,
            "repeatWeekdays": [weekday_of(days_from_today(1))],
        },
    )
    private_lesson = await call(
        alex,
        "createOffering",
        {
            "holidays": "keep",
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["card", "venmo", "zelle"],
            "cardTiming": "after_session",
            "acceptsCredits": True,
            "audience": "all",
            "courtId": court["id"],
            "startDate": days_from_today(2),
            "startTime": "16:00",
            "durationMinutes": 60,
            "slotsPerDay": 3,
            "repeatWeekdays": [weekday_of(days_from_today(2)), weekday_of(days_from_today(4))],
        },
    )
    juniors = await call(
        alex,
        "createOffering",
        {
            "holidays": "keep",
            "kind": "group",
            "title": "Junior Development (10–14)",
            "capacity": 6,
            "priceCents": 3500,
            "methods": ["venmo", "zelle", "cash"],
            "audience": "juniors",
            "courtId": court["id"],
            "startDate": days_from_today(3),
            "startTime": "15:30",
            "durationMinutes": 75,
            "repeatWeekdays": [weekday_of(days_from_today(3))],
        },
    )
    await call(
        alex, "addPackage", {"name": "10 private lessons", "credits": 10, "priceCents": 80000, "validDays": 180, "durationMinutes": 60, "kinds": ["private"]}
    )
    await call(
        sam,
        "createOffering",
        {
            "holidays": "keep",
            "kind": "hitting",
            "title": "Paid hitting",
            "capacity": 1,
            "priceCents": 6000,
            "methods": ["card"],
            "startDate": days_from_today(1),
            "startTime": "07:00",
            "durationMinutes": 60,
            "slotsPerDay": 2,
            "repeatWeekdays": [0, 6, weekday_of(days_from_today(1))],
        },
    )
    await call(maya, "updatePlayer", {"playerId": maya["playerId"], "ntrp": 3.5, "gender": "female"})
    await call(sarah, "updatePlayer", {"playerId": sarah["playerId"], "ntrp": 3.5, "gender": "female"})
    [clinic_session] = await db.db.query(FIRST_SESSION, [clinic["offering"]["id"]])
    for player, method in [(maya, "card"), (sarah, "venmo")]:
        booked = await call(player, "createBooking", {"sessionId": clinic_session["id"], "method": method})
        if booked.get("checkoutUrl"):
            await simulate_checkout(checkout_id(booked["checkoutUrl"]))
    [_, later_clinic] = await db.db.query(FIRST_TWO_SESSIONS, [clinic["offering"]["id"]])
    refunded = await call(sarah, "createBooking", {"sessionId": later_clinic["id"], "method": "card"})
    if refunded.get("checkoutUrl"):
        await simulate_checkout(checkout_id(refunded["checkoutUrl"]))
    await call(alex, "cancelBooking", {"bookingId": refunded["booking"]["id"]})
    await call(sam, "createBooking", {"sessionId": later_clinic["id"], "method": "venmo"})
    saturday = days_from_today(5 + (6 - weekday_of(days_from_today(5)) + 7) % 7)
    match_play = await call(
        alex,
        "createOffering",
        {
            "holidays": "keep",
            "kind": "group",
            "title": "Saturday Match Play",
            "capacity": 2,
            "priceCents": 3000,
            "methods": ["venmo", "cash"],
            "courtId": court["id"],
            "startDate": saturday,
            "startTime": "10:00",
            "durationMinutes": 90,
            "repeatWeekdays": [weekday_of(saturday)],
        },
    )
    [match_session] = await db.db.query(FIRST_SESSION, [match_play["offering"]["id"]])
    for player, method in [(maya, "cash"), (sarah, "venmo"), (sam, "cash")]:
        placed = await call(player, "createBooking", {"sessionId": match_session["id"], "method": method})
        if player == sarah:
            await call(sarah, "markBookingSent", {"bookingId": placed["booking"]["id"], "method": "venmo"})
    cardio_day = days_from_today(2)
    cardio = await call(
        alex,
        "createOffering",
        {
            "holidays": "keep",
            "kind": "group",
            "title": "Cardio Tennis",
            "capacity": 3,
            "priceCents": 2500,
            "methods": ["venmo", "cash"],
            "courtId": court["id"],
            "startDate": cardio_day,
            "startTime": "09:00",
            "durationMinutes": 60,
            "repeatWeekdays": [weekday_of(cardio_day)],
        },
    )
    [cardio_session] = await db.db.query(FIRST_SESSION, [cardio["offering"]["id"]])
    for player, method in [(maya, "venmo"), (sarah, "cash")]:
        await call(player, "createBooking", {"sessionId": cardio_session["id"], "method": method})
    semi = await call(
        alex,
        "createOffering",
        {
            "holidays": "keep",
            "kind": "semi_private",
            "title": "Small group lesson",
            "capacity": 2,
            "priceCents": 6000,
            "methods": ["venmo", "zelle", "cash"],
            "courtId": court["id"],
            "startDate": days_from_today(4),
            "startTime": "09:00",
            "durationMinutes": 60,
            "allowOverlap": True,
        },
    )
    for player, method in [(maya, "cash"), (sarah, "zelle")]:
        await call(player, "createBooking", {"sessionId": semi["sessionId"], "method": method})
    last_month = LAST_MONTH
    await db.db.query(BACKDATE_PAYMENT.format(month=last_month), [refunded["booking"]["id"]])
    await db.db.query(BACKDATE_REFUND.format(month=last_month), [refunded["booking"]["id"]])

    state["court"] = court
    state["clinic_session"] = clinic_session
    state["match_session"] = match_session
    state["match_play"] = match_play
    state["cardio_session"] = cardio_session
    state["cardio"] = cardio
    state["private_lesson"] = private_lesson
    state["juniors"] = juniors


async def seed_private_lessons(state: dict[str, Any]) -> None:
    alex, dave, maya = (state[key] for key in ("alex", "dave", "maya"))
    court = state["court"]
    leo = state["leo"]
    juniors = state["juniors"]
    private_lesson = state["private_lesson"]
    leo_day = days_from_today(6)
    await call(
        alex,
        "createOffering",
        {
            "holidays": "keep",
            "kind": "private",
            "title": "Leo’s private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["card", "venmo", "zelle", "cash"],
            "cardTiming": "at_booking",
            "courtId": court["id"],
            "startDate": leo_day,
            "startTime": "17:00",
            "durationMinutes": 60,
            "repeatWeekdays": [weekday_of(leo_day)],
            "endDate": add_days(leo_day, 28),
            "forPlayerId": leo["id"],
            "allowOverlap": True,
        },
    )
    await call(
        alex,
        "createOffering",
        {
            "holidays": "keep",
            "kind": "private",
            "title": "Maya’s private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["card", "venmo", "cash"],
            "cardTiming": "at_booking",
            "courtId": court["id"],
            "startDate": days_from_today(10),
            "startTime": "13:00",
            "durationMinutes": 60,
            "forPlayerId": maya["playerId"],
            "allowOverlap": True,
        },
    )
    [junior_session, past_junior] = await db.db.query(JUNIOR_TWO_SESSIONS, [juniors["offering"]["id"]])
    await call(dave, "createBooking", {"sessionId": junior_session["id"], "playerIds": [leo["id"]], "method": "zelle"})
    await call(alex, "moveSession", {"sessionId": junior_session["id"], "startTime": "16:30"})
    owed = await call(dave, "createBooking", {"sessionId": past_junior["id"], "playerIds": [leo["id"]], "method": "venmo"})
    await db.db.query(
        SHIFT_SESSION_A_WEEK_EARLIER,
        [past_junior["id"], junior_session["startsAt"], junior_session["endsAt"], junior_session["timezone"]],
    )
    await forget_notices(past_junior["id"])
    await forget_updates(past_junior["id"])
    await call(alex, "remindToPay", {"bookingId": owed["booking"]["id"]})
    [past_private] = await db.db.query(LAST_SESSION, [private_lesson["offering"]["id"]])
    failed = await call(maya, "createBooking", {"sessionId": past_private["id"], "method": "card"})
    if failed.get("checkoutUrl"):
        await simulate_checkout(checkout_id(failed["checkoutUrl"]))
    await db.db.query(PRIVATE_DAY.format(start=local_day(-2, "16:00"), end=local_day(-2, "17:00")), [past_private["id"]])
    await forget_notices(past_private["id"])
    await forget_updates(past_private["id"])
    await db.db.query(
        MARK_BOOKING_FAILED,
        [failed["booking"]["id"], past_private["id"]],
    )
