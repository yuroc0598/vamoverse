from __future__ import annotations

from typing import Any
from urllib.parse import parse_qs, urlparse

from app.core import db
from app.shared.time import add_days, days_from_today, weekday_of, zoned_to_utc
from scripts.seed.people import born
from scripts.seed.shared import call, checkout_id, simulate_checkout

FIRST_PLAN_DAY = "SELECT id FROM event_days WHERE event_id = $1 AND status = 'scheduled' ORDER BY date LIMIT 1"
EXTEND_HOLD = "UPDATE event_registrations SET hold_expires_at = now() + interval '4 hours' WHERE id = $1 AND status = 'held'"
RAVI_UTR = "UPDATE players SET utr_singles = 4.1, tier = NULL WHERE id = $1"
KAI_UTR = "UPDATE players SET utr_singles = 3.2, tier = NULL WHERE id = $1"
SAM_NTRP_TEMP = "UPDATE players SET ntrp = 4.5, utr_singles = NULL WHERE id = $1"
SAM_UTR_RESTORE = "UPDATE players SET ntrp = NULL, utr_singles = 10.5 WHERE id = $1"
SUMMER_DAYS = (
    "UPDATE event_days d SET date = v.day, starts_at = (v.day + time '09:00') AT TIME ZONE 'America/Los_Angeles',"
    " ends_at = (v.day + time '12:00') AT TIME ZONE 'America/Los_Angeles'"
    " FROM (SELECT id, DATE '2026-07-13' + (row_number() OVER (ORDER BY date) - 1)::int AS day"
    " FROM event_days WHERE event_id = $1) v WHERE d.id = v.id"
)
MARK_EVENT_COMPLETED = "UPDATE events SET status = 'completed' WHERE id = $1"
WAIVER_BODY = (
    "I understand tennis involves physical activity and some risk of injury. I allow my child to take part and agree to follow the coaches’ instructions."
)


async def seed_camps(state: dict[str, Any]) -> None:
    alex, sam, dave, sarah, ken, maya = (state[key] for key in ("alex", "sam", "dave", "sarah", "ken", "maya"))
    court = state["court"]
    leo = state["leo"]
    kai = state["kai"]
    ren = state["ren"]
    camp_start = days_from_today(21 + (8 - weekday_of(days_from_today(21))) % 7)
    camp = await call(
        alex,
        "createEvent",
        {
            "kind": "camp",
            "title": "Junior Camp",
            "description": "Five mornings of technique, footwork and match play. Bring water and a hat.",
            "audience": "juniors",
            "courtId": court["id"],
            "methods": ["card", "venmo"],
            "capacity": 12,
            "ageMin": 8,
            "ageMax": 14,
            "level": {"tiers": ["orange_ball", "green_ball", "beginner", "intermediate"]},
            "schedule": {"startDate": camp_start, "endDate": add_days(camp_start, 4), "weekdays": [1, 2, 3, 4, 5], "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "options": [
                {"label": "Whole week", "priceCents": 42500, "earlyPriceCents": 37500, "earlyUntil": days_from_today(10)},
                {
                    "label": "Mon–Wed",
                    "priceCents": 27000,
                    "dates": [camp_start, add_days(camp_start, 1), add_days(camp_start, 2)],
                    "capacity": 1,
                },
            ],
            "waiverBody": WAIVER_BODY,
        },
    )
    await call(alex, "publishEvent", {"eventId": camp["event"]["id"]})
    [plan_day] = await db.db.query(FIRST_PLAN_DAY, [camp["event"]["id"]])
    await call(
        alex,
        "postDayPlan",
        {"eventId": camp["event"]["id"], "dayId": plan_day["id"], "skills": ["volley", "strategy"], "note": "Serves and point play. Bring water."},
    )
    await call(
        alex, "addClientInvites", {"contacts": [{"name": "Priya Shah", "email": "priya@demo.vamoverse.app"}, {"name": "Tom Lee", "phone": "(415) 555-0142"}]}
    )
    camp_view = await call(dave, "getEvent", {"eventId": camp["event"]["id"]})
    whole, mon_wed = camp_view["options"]
    waiver = camp_view["waiver"]
    mia = next(p for p in camp_view["family"] if p["displayName"] == "Mia Kim")
    for player_id, option, consent, method in [(leo["id"], whole["id"], False, "card"), (mia["id"], mon_wed["id"], True, "venmo")]:
        signed = await call(
            dave,
            "registerForEvent",
            {
                "eventId": camp["event"]["id"],
                "optionId": option,
                "playerId": player_id,
                "photoConsent": consent,
                "waiver": {"waiverId": waiver["id"], "signatureName": "Dave Kim", "agree": True},
                "method": method,
            },
        )
        if signed.get("checkoutUrl"):
            await simulate_checkout(checkout_id(signed["checkoutUrl"]))
    ava = await call(
        sarah,
        "addJunior",
        {"displayName": "Ava Patel", "birthDate": born(10, 60), "gender": "female", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    await call(
        sarah,
        "registerForEvent",
        {
            "eventId": camp["event"]["id"],
            "optionId": mon_wed["id"],
            "playerId": ava["id"],
            "photoConsent": True,
            "waiver": {"waiverId": waiver["id"], "signatureName": "Sarah Patel", "agree": True},
            "method": "venmo",
        },
    )
    held = await call(
        ken,
        "registerForEvent",
        {
            "eventId": camp["event"]["id"],
            "optionId": whole["id"],
            "playerId": ren["id"],
            "photoConsent": True,
            "waiver": {"waiverId": waiver["id"], "signatureName": "Ken Ito", "agree": True},
            "method": "card",
        },
    )
    await db.db.query(EXTEND_HOLD, [held["registration"]["id"]])
    winter_start = days_from_today(35 + (8 - weekday_of(days_from_today(35))) % 7)
    winter = await call(
        alex,
        "createEvent",
        {
            "kind": "camp",
            "title": "Winter Camp",
            "description": "Three mornings of serves, returns and point play for ages 10 to 14.",
            "audience": "juniors",
            "courtId": court["id"],
            "methods": ["card", "venmo", "cash"],
            "capacity": 16,
            "ageMin": 10,
            "ageMax": 14,
            "schedule": {"startDate": winter_start, "endDate": add_days(winter_start, 2), "weekdays": [1, 2, 3], "startTime": "09:00", "endTime": "15:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "options": [{"label": "All three days", "priceCents": 30000}],
        },
    )
    await call(alex, "publishEvent", {"eventId": winter["event"]["id"]})
    match_day = days_from_today(28 + (6 - weekday_of(days_from_today(28)) + 7) % 7)
    fall = await call(
        alex,
        "createEvent",
        {
            "kind": "match",
            "title": "Fremont Open",
            "description": "Boys 14U singles and open doubles. Check in 20 minutes before your match.",
            "audience": "all",
            "courtId": court["id"],
            "methods": ["cash"],
            "capacity": 48,
            "schedule": {"startDate": match_day, "endDate": add_days(match_day, 1), "startTime": "08:00", "endTime": "18:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "options": [
                {"label": "Boys 14U singles", "priceCents": 4500, "capacity": 16, "division": {"format": "singles", "gender": "boys", "ageMax": 14}},
                {
                    "label": "Open doubles",
                    "priceCents": 3000,
                    "capacity": 16,
                    "division": {"format": "doubles", "gender": "open", "level": {"system": "ntrp", "min": 3, "max": 5}},
                },
            ],
        },
    )
    await call(alex, "publishEvent", {"eventId": fall["event"]["id"]})
    boys, doubles = (await call(alex, "getHostedEvent", {"eventId": fall["event"]["id"]}))["options"]
    ravi = await call(
        sarah,
        "addJunior",
        {"displayName": "Ravi Patel", "birthDate": born(13, 200), "gender": "male", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    await db.db.query(RAVI_UTR, [ravi["id"]])
    await db.db.query(KAI_UTR, [kai["id"]])
    for parent, player_id, consent in [(sarah, ravi["id"], True), (ken, kai["id"], True), (dave, leo["id"], False), (ken, ren["id"], True)]:
        await call(parent, "registerForEvent", {"eventId": fall["event"]["id"], "optionId": boys["id"], "playerId": player_id, "photoConsent": consent})
    generated = await call(alex, "makeDraw", {"optionId": boys["id"], "format": "single_elimination", "seeding": "rating"})
    seed_order = [next(e for e in generated["entries"] if e["names"][0] == name)["key"] for name in ["Ravi Patel", "Kai Ito", "Leo Kim", "Ren Ito"]]
    seeded = await call(alex, "setSeeds", {"optionId": boys["id"], "order": seed_order})
    await call(alex, "publishDraw", {"optionId": boys["id"]})
    sf1, sf2 = seeded["rounds"][0]["matches"]
    nine = zoned_to_utc(match_day, "09:00", "America/Los_Angeles").isoformat()
    await call(alex, "scheduleMatch", {"matchId": sf1["id"], "startsAt": nine, "courtLabel": "Court 1"})
    await call(alex, "scheduleMatch", {"matchId": sf2["id"], "startsAt": nine, "courtLabel": "Court 2"})
    await call(alex, "setMatchResult", {"matchId": sf1["id"], "outcome": "completed", "winner": "a", "sets": [{"a": 6, "b": 3}, {"a": 6, "b": 4}]})
    maya_entry = await call(
        maya, "registerForEvent", {"eventId": fall["event"]["id"], "optionId": doubles["id"], "playerId": maya["playerId"], "photoConsent": True}
    )
    partner_link = (await call(maya, "getRegistration", {"registrationId": maya_entry["registration"]["id"]}))["partnerLink"]
    await call(
        sarah,
        "registerForEvent",
        {
            "eventId": fall["event"]["id"],
            "optionId": doubles["id"],
            "playerId": sarah["playerId"],
            "photoConsent": True,
            "partner": {"inviteCode": parse_qs(urlparse(partner_link).query)["partner"][0]},
        },
    )
    await db.db.query(SAM_NTRP_TEMP, [sam["playerId"]])
    await call(
        sam,
        "registerForEvent",
        {"eventId": fall["event"]["id"], "optionId": doubles["id"], "playerId": sam["playerId"], "photoConsent": True, "partner": {"lookingForPartner": True}},
    )
    await db.db.query(SAM_UTR_RESTORE, [sam["playerId"]])

    state["camp"] = camp
    state["ava"] = ava


async def seed_summer_camp(state: dict[str, Any]) -> None:
    alex, court = (state[key] for key in ("alex", "court"))
    summer = await call(
        alex,
        "createEvent",
        {
            "kind": "camp",
            "title": "Summer Camp 2026",
            "description": "A week of drills, footwork and match play.",
            "audience": "juniors",
            "courtId": court["id"],
            "methods": ["venmo", "cash"],
            "capacity": 12,
            "ageMin": 8,
            "ageMax": 14,
            "schedule": {"startDate": days_from_today(60), "endDate": days_from_today(64), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "options": [{"label": "Whole week", "priceCents": 32500}],
        },
    )
    await db.db.query(SUMMER_DAYS, [summer["event"]["id"]])
    await db.db.query(MARK_EVENT_COMPLETED, [summer["event"]["id"]])


async def seed_winter_camp(state: dict[str, Any]) -> None:
    alex, court = (state[key] for key in ("alex", "court"))
    winter_junior_start = days_from_today(14 + (8 - weekday_of(days_from_today(14))) % 7)
    winter_junior = await call(
        alex,
        "createEvent",
        {
            "kind": "camp",
            "title": "Winter Junior Camp",
            "description": "Three days of serves, returns and match play for ages 8 to 14. Bring water and a snack.",
            "audience": "juniors",
            "courtId": court["id"],
            "methods": ["card", "venmo"],
            "capacity": 20,
            "ageMin": 8,
            "ageMax": 14,
            "schedule": {
                "startDate": winter_junior_start,
                "endDate": add_days(winter_junior_start, 2),
                "weekdays": [1, 2, 3],
                "startTime": "09:00",
                "endTime": "15:00",
            },
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "pricing": {"mode": "full", "priceCents": 22500},
            "waiverBody": WAIVER_BODY,
        },
    )
    await call(alex, "publishEvent", {"eventId": winter_junior["event"]["id"]})
