from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from app.core import db
from app.shared.time import days_from_today, zoned_to_utc
from scripts.seed.lessons import forget_notices, local_day
from scripts.seed.people import person
from scripts.seed.shared import call, checkout_id, local_slot, open_at, simulate_checkout

OLIVIA_CITY = "UPDATE users SET city = 'Fremont' WHERE id = $1"
OLIVIA_SESSION_DONE = "UPDATE sessions SET starts_at = {start}, ends_at = {end}, status = 'completed' WHERE id = $1"
OLIVIA_OFFERING_DATES = "UPDATE offerings SET start_date = ((now() AT TIME ZONE 'America/Los_Angeles')::date - 12), start_time = '10:00' WHERE id = $1"
OLIVIA_BOOKING_ATTENDED = "UPDATE bookings SET status = 'attended', payment_status = 'paid_external', created_at = {at}, updated_at = now() WHERE id = $1"
OLIVIA_MESSAGES_BACKDATED = (
    "UPDATE messages m SET created_at = {at} FROM conversations c WHERE m.conversation_id = c.id AND c.provider_id = $1 AND c.direct_user_id = $2"
)
OLIVIA_CONVERSATION_BACKDATED = "UPDATE conversations SET last_message_at = {at} WHERE provider_id = $1 AND direct_user_id = $2"
FALL_CLINIC_SESSION_DONE = "UPDATE sessions SET starts_at = {start}, ends_at = {end}, status = 'completed' WHERE id = $1"
FALL_CLINIC_OFFERING = (
    "UPDATE offerings SET start_date = ((now() AT TIME ZONE 'America/Los_Angeles')::date - 70),"
    " start_time = '09:00',"
    " repeat_weekdays = ARRAY[extract(dow FROM ((now() AT TIME ZONE 'America/Los_Angeles')::date - 28))::int],"
    " end_date = ((now() AT TIME ZONE 'America/Los_Angeles')::date - 28), status = 'archived' WHERE id = $1"
)
FALL_CLINIC_BOOKING = "UPDATE bookings SET status = 'attended', payment_status = 'paid_external', updated_at = now() WHERE id = $1"
PRUNE_EMPTY_PRIVATE_SESSIONS = (
    "DELETE FROM sessions s USING offerings o WHERE s.offering_id = o.id AND o.title = 'Private lesson'"
    " AND o.kind = 'private' AND s.status = 'scheduled' AND s.starts_at > now()"
    " AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id)"
)


def hours_until(days: int, time: str) -> float:
    return (zoned_to_utc(days_from_today(days), time, "America/Los_Angeles").timestamp() - datetime.now(UTC).timestamp()) / 3600


async def seed_history(state: dict[str, Any]) -> None:
    alex, sarah = (state[key] for key in ("alex", "sarah"))
    ava = state["ava"]
    court = state["court"]
    await call(
        alex,
        "updateCoachSettings",
        {
            "bio": (
                "I’ve coached in Fremont and San Jose for twelve years: adult doubles, junior development and match play. Lessons are relaxed, focused and fun."
            )
        },
    )
    olivia = await person("olivia@demo.vamoverse.app", "Olivia Martinez", "+14155550109", {"level": {"ntrp": 3.5}})
    await db.db.query(OLIVIA_CITY, [olivia["userId"]])
    olivia_slot = await local_slot(alex["providerId"], hours_until(9, "10:00"), 60, hours_until(9, "08:00"), hours_until(9, "17:00"))
    olivia_lesson = await call(
        alex,
        "createOffering",
        {
            "holidays": "keep",
            "kind": "private",
            "title": "Olivia’s private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "courtId": court["id"],
            "startDate": olivia_slot["date"],
            "startTime": olivia_slot["time"],
            "durationMinutes": 60,
            "allowOverlap": True,
        },
    )
    olivia_booked = await call(olivia, "createBooking", {"sessionId": olivia_lesson["sessionId"], "method": "cash"})
    await db.db.query(OLIVIA_SESSION_DONE.format(start=local_day(-12, "10:00"), end=local_day(-12, "11:00")), [olivia_lesson["sessionId"]])
    await db.db.query(
        OLIVIA_OFFERING_DATES,
        [olivia_lesson["offering"]["id"]],
    )
    await db.db.query(OLIVIA_BOOKING_ATTENDED.format(at=local_day(-14, "18:00")), [olivia_booked["booking"]["id"]])
    await forget_notices(olivia_lesson["sessionId"])
    await db.db.query(OLIVIA_MESSAGES_BACKDATED.format(at=local_day(-14, "18:00")), [alex["providerId"], olivia["userId"]])
    await db.db.query(OLIVIA_CONVERSATION_BACKDATED.format(at=local_day(-14, "18:00")), [alex["providerId"], olivia["userId"]])
    clinic_slot = await local_slot(alex["providerId"], hours_until(9, "10:00"), 60, hours_until(9, "08:00"), hours_until(9, "17:00"))
    fall_clinic = await call(
        alex,
        "createOffering",
        {
            "holidays": "keep",
            "kind": "group",
            "title": "Fall Junior Clinic",
            "capacity": 8,
            "priceCents": 3500,
            "methods": ["venmo", "cash"],
            "audience": "juniors",
            "courtId": court["id"],
            "startDate": clinic_slot["date"],
            "startTime": clinic_slot["time"],
            "durationMinutes": 60,
            "allowOverlap": True,
        },
    )
    ava_booked = await call(sarah, "createBooking", {"sessionId": fall_clinic["sessionId"], "playerIds": [ava["id"]], "method": "cash"})
    await db.db.query(FALL_CLINIC_SESSION_DONE.format(start=local_day(-28, "09:00"), end=local_day(-28, "10:00")), [fall_clinic["sessionId"]])
    await db.db.query(
        FALL_CLINIC_OFFERING,
        [fall_clinic["offering"]["id"]],
    )
    await db.db.query(FALL_CLINIC_BOOKING, [ava_booked["booking"]["id"]])
    await forget_notices(fall_clinic["sessionId"])

    state["olivia"] = olivia
    state["olivia_lesson"] = olivia_lesson
    state["olivia_booked"] = olivia_booked


async def seed_hitting_pack(state: dict[str, Any]) -> None:
    sam, olivia, alex, maya = (state[key] for key in ("sam", "olivia", "alex", "maya"))
    hitting_slot = await open_at(sam["providerId"], 6, "09:30", 60)
    hitting_request = await call(
        sam,
        "createOffering",
        {
            "holidays": "keep",
            "kind": "hitting",
            "title": "Paid hitting",
            "capacity": 1,
            "priceCents": 6000,
            "methods": ["card"],
            "audience": "adults",
            "levelSystem": "ntrp",
            "levelMin": 4.5,
            "levelMax": 6,
            "startDate": hitting_slot["date"],
            "startTime": hitting_slot["time"],
            "durationMinutes": 60,
            "allowOverlap": True,
        },
    )
    await call(olivia, "createBooking", {"sessionId": hitting_request["sessionId"], "method": "card"})
    [prepaid_pack] = (await call(alex, "listPackages", {}))["items"]
    prepaid_buy = await call(maya, "buyPackage", {"packageId": prepaid_pack["id"]})
    await simulate_checkout(checkout_id(prepaid_buy["checkoutUrl"]))


async def seed_junior_lesson(state: dict[str, Any]) -> None:
    alex, court = (state[key] for key in ("alex", "court"))
    junior_lesson: dict[str, str] | None = None
    for days in [8, 10]:
        if junior_lesson:
            date = ""
            for day in range(days, days + 14):
                slot = await open_at(alex["providerId"], day, junior_lesson["time"], 60)
                if slot["time"] == junior_lesson["time"]:
                    date = slot["date"]
                    break
            if not date:
                raise RuntimeError("no free junior opening at the definition’s own time")
            await call(alex, "addOfferingDate", {"offeringId": junior_lesson["id"], "date": date, "allowOverlap": True})
            continue
        slot = await open_at(alex["providerId"], days, "17:00", 60)
        created = await call(
            alex,
            "createOffering",
            {
                "holidays": "keep",
                "kind": "private",
                "title": "Junior private lesson",
                "capacity": 1,
                "priceCents": 9000,
                "methods": ["card", "venmo"],
                "cardTiming": "at_booking",
                "audience": "juniors",
                "courtId": court["id"],
                "startDate": slot["date"],
                "startTime": slot["time"],
                "durationMinutes": 60,
                "allowOverlap": True,
            },
        )
        junior_lesson = {"id": created["offering"]["id"], "time": slot["time"]}


async def seed_outside_lesson(state: dict[str, Any]) -> None:
    alex, dave, leo, court = (state[key] for key in ("alex", "dave", "leo", "court"))
    outside_slot = await open_at(alex["providerId"], 5, "17:00", 60)
    outside = await call(
        alex,
        "createOffering",
        {
            "holidays": "keep",
            "kind": "private",
            "title": "Leo’s private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["venmo"],
            "audience": "juniors",
            "courtId": court["id"],
            "startDate": outside_slot["date"],
            "startTime": outside_slot["time"],
            "durationMinutes": 60,
            "allowOverlap": True,
        },
    )
    outside_booked = await call(dave, "createBooking", {"sessionId": outside["sessionId"], "playerIds": [leo["id"]], "method": "venmo"})
    await call(dave, "markBookingSent", {"bookingId": outside_booked["booking"]["id"], "method": "venmo"})
    await call(alex, "markBookingPaid", {"bookingId": outside_booked["booking"]["id"], "method": "venmo"})
    await call(alex, "cancelSession", {"sessionId": outside["sessionId"], "reasonKey": "weather"})
    await db.db.query(PRUNE_EMPTY_PRIVATE_SESSIONS)
