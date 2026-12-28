from __future__ import annotations

import os
from datetime import timedelta

from app.core import db
from app.core.fixture_guard import self_play_violations
from app.shared.time import days_from_today, zoned_to_utc
from scripts.seed.people import actor_by_phone
from scripts.seed.shared import FIRST_COURT, call

FREE_SLOT_ANY = "SELECT 1 FROM sessions WHERE provider_id = ANY($1) AND status = 'scheduled' AND starts_at < $3 AND ends_at > $2 LIMIT 1"
SELF_BOOKINGS = (
    'SELECT b.id, b.offering_id AS "offeringId", b.status, b.pay_method AS method FROM bookings b'
    " JOIN players p ON p.id = b.player_id JOIN providers pr ON pr.id = b.provider_id"
    " WHERE p.user_id = $1 AND b.booked_by_user_id = $1 AND pr.user_id <> $1"
)
OFFERING_SESSION_COUNTS = "SELECT count(*)::int AS n, count(*) FILTER (WHERE status = 'scheduled')::int AS scheduled FROM sessions WHERE offering_id = $1"
OFFERING_BOOKING_COUNT = "SELECT count(*)::int AS n FROM bookings WHERE offering_id = $1"
PLAYER_LEVEL = "SELECT ntrp FROM players WHERE id = $1"


SELF_PLAY_FIXTURE_TITLE = "Hit with Alex"


async def open_for_all(provider_ids: list[str], days: int, time: str, minutes: int) -> dict[str, str]:
    date = days_from_today(days)
    hour, minute = (int(v) for v in time.split(":"))
    for step in range(12):
        total = hour * 60 + minute + step * 30
        at = f"{total // 60:02d}:{total % 60:02d}"
        starts = zoned_to_utc(date, at, "America/Los_Angeles")
        taken = await db.db.query(FREE_SLOT_ANY, [provider_ids, starts, starts + timedelta(minutes=minutes)])
        if not taken:
            return {"date": date, "time": at}
    raise RuntimeError(f"no {minutes}-minute opening for both coaches on day {days}")


async def seed_self_play_fixture() -> bool:
    refused = self_play_violations(os.environ)
    if refused:
        raise RuntimeError(f"Self-play fixture refused, nothing written: {'; '.join(refused)}.")
    alex = await actor_by_phone("+14155550101")
    sam = await actor_by_phone("+14155550102")
    offers = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1 AND title = $2", [sam["providerId"], SELF_PLAY_FIXTURE_TITLE])
    self_bookings = await db.db.query(SELF_BOOKINGS, [alex["userId"]])
    if len(offers) > 1:
        raise RuntimeError("self-play fixture stopped, nothing written: more than one Hit with Alex offering exists")
    if len(offers) == 1:
        [counts] = await db.db.query(OFFERING_SESSION_COUNTS, [offers[0]["id"]])
        [booked] = await db.db.query(OFFERING_BOOKING_COUNT, [offers[0]["id"]])
        whole = (
            counts["n"] == 1
            and counts["scheduled"] == 1
            and (booked["n"] == 1)
            and (len(self_bookings) == 1)
            and (self_bookings[0]["offeringId"] == offers[0]["id"])
            and (self_bookings[0]["status"] == "confirmed")
            and (self_bookings[0]["method"] == "cash")
        )
        if not whole:
            raise RuntimeError(
                "self-play fixture stopped, nothing written: Hit with Alex exists without exactly one"
                " confirmed cash self-booking by Alex on its one scheduled session"
            )
        return False
    if self_bookings:
        raise RuntimeError("self-play fixture stopped, nothing written: Alex already has a self-play booking that is not this fixture")
    [level] = await db.db.query(PLAYER_LEVEL, [alex["playerId"]])
    if level["ntrp"] is None or level["ntrp"] < 4.5 or level["ntrp"] > 6:
        raise RuntimeError("self-play fixture stopped, nothing written: Alex has no level that fits the hit")
    courts = await db.db.query(FIRST_COURT, [sam["providerId"]])
    slot = await open_for_all([alex["providerId"], sam["providerId"]], 2, "15:00", 60)
    hit = await call(
        sam,
        "createOffering",
        {
            "holidays": "keep",
            "kind": "hitting",
            "title": SELF_PLAY_FIXTURE_TITLE,
            "capacity": 1,
            "priceCents": 6000,
            "methods": ["cash"],
            "audience": "adults",
            "levelSystem": "ntrp",
            "levelMin": 4.5,
            "levelMax": 6,
            **({"courtId": courts[0]["id"]} if courts else {}),
            "startDate": slot["date"],
            "startTime": slot["time"],
            "durationMinutes": 60,
        },
    )
    try:
        await call(alex, "createBooking", {"sessionId": hit["sessionId"], "method": "cash"})
    except Exception as error:
        raise RuntimeError(
            "self-play fixture stopped with a partial state: Hit with Alex exists without Alex’s booking. Reseed a fresh disposable database."
        ) from error
    return True
