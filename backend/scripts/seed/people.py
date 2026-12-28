from __future__ import annotations

import hashlib
import hmac
from contextlib import suppress
from datetime import UTC, datetime, timedelta
from typing import Any

from app.core import db, ids
from app.core.db import tx
from app.domains.accounts.service.accounts import ensure_actor, load_actor
from app.domains.accounts.service.passwords import hash_password
from app.domains.accounts.service.usernames import claim_username, set_username
from app.shared.time import days_from_today
from scripts.seed.shared import CLEAR_JUNIOR_TIER, DEV_PASSWORD, call, simulate_connect

USER_PREPARE = "SELECT phone, phone_verified_at IS NOT NULL AS verified, password_hash IS NOT NULL AS has_password FROM users WHERE id = $1"
PHONE_TAKEN = "SELECT 1 FROM users WHERE phone = $1 AND id <> $2"
USER_PREPARED_UPDATE = (
    "UPDATE users SET phone = COALESCE($2, phone), phone_verified_at = COALESCE(phone_verified_at, now()),"
    " password_set_at = COALESCE(password_set_at, now()), password_hash = COALESCE(password_hash, $3),"
    " updated_at = now() WHERE id = $1"
)
PLAYER_TIER_FILL = (
    "UPDATE players p SET tier = 'intermediate', updated_at = now() FROM users u WHERE p.user_id = u.id"
    " AND u.id = $1 AND u.onboarded_at IS NOT NULL AND u.plays_tennis IS DISTINCT FROM false"
    " AND p.utr_singles IS NULL AND p.utr_doubles IS NULL AND p.ntrp IS NULL AND p.wtn IS NULL AND p.tier IS NULL"
)
USER_BY_EMAIL = "SELECT id FROM users WHERE lower(email) = $1"
USER_BY_PHONE = "SELECT id FROM users WHERE phone = $1"
PROVIDER_PAYOUT_HANDLES = (
    "UPDATE providers SET venmo_handle = 'alex-rivera-tennis', venmo_qr = $2, zelle_qr = $3, zelle_contact = 'alex@demo.vamoverse.app' WHERE id = $1"
)
LEE_ONBOARDED = "UPDATE users SET onboarded_at = now(), adult_confirmed_at = now() WHERE id = $1"
CITY_BY_NAME = (
    "UPDATE users u SET city = v.city FROM (VALUES ('alex', 'San Jose'), ('sam', 'Fremont'), ('maya', 'Fremont'),"
    " ('sarah', 'Fremont'), ('dave', 'Fremont'), ('ken', 'San Jose'), ('lee', 'Oakland')) v(name, city)"
    " WHERE u.email = v.name || '@demo.vamoverse.app'"
)
KEN_UTR = "UPDATE players SET utr_singles = 5.2 WHERE user_id = (SELECT id FROM users WHERE email = 'ken@demo.vamoverse.app') AND guardian_user_id IS NULL"
PROVIDER_VERIFIED = "UPDATE providers SET safety_status = 'verified' WHERE id = $1"
MIA_SESSION = (
    "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled'"
    " AND starts_at > now() + interval '2 days' AND (starts_at AT TIME ZONE $2)::time = '18:00'"
    " ORDER BY starts_at LIMIT 1"
)
PROVIDER_INVITE = "SELECT invite_code FROM providers WHERE id = $1"


def born(years: int, days_more: int) -> str:
    return (datetime.now(UTC) - timedelta(days=years * 365 + days_more)).date().isoformat()


async def dev_prepare(user_id: str, password: str = DEV_PASSWORD) -> None:
    [user] = await db.db.query(USER_PREPARE, [user_id]) or [None]
    if user is None:
        return
    phone = user["phone"]
    if not user["verified"] and phone:
        taken = await db.db.query(PHONE_TAKEN, [phone, user_id])
        phone = phone if not taken else None
    if not user["verified"] and (not phone):
        digest = hmac.new(b"dev-phone", user_id.encode(), hashlib.sha256).hexdigest()
        seed = int(digest[:8], 16)
        for i in range(80000):
            n = (seed + i) % 80000
            candidate = f"+1{200 + n // 100}55501{n % 100:02d}"
            taken = await db.db.query(PHONE_TAKEN, [candidate, user_id])
            if not taken:
                phone = candidate
                break
    hashed = None if user["has_password"] else await hash_password(password)
    await db.db.query(USER_PREPARED_UPDATE, [user_id, phone, hashed])
    await db.db.query(PLAYER_TIER_FILL, [user_id])


async def account(user_id: str, email: str, name: str, phone: str) -> Any:
    actor = await ensure_actor(db.db, {"id": user_id, "email": email, "name": name, "phone": phone})
    await dev_prepare(actor["userId"])
    return await load_actor(db.db, actor["userId"])


async def person(email: str, name: str, phone: str, roles: dict[str, Any] | None = None) -> Any:
    roles = roles or {}
    found = await db.db.query(USER_BY_EMAIL, [email])
    actor = await account(found[0]["id"] if found else ids.new_id("usr"), email, name, phone)
    if actor["onboarded"]:
        return actor
    kids = roles.get("kid")
    body: dict[str, Any] = {
        "displayName": name,
        "adult": True,
        "offersCoaching": roles.get("coaching", False),
        "offersHitting": roles.get("hitting", False),
        "playsTennis": roles.get("playsTennis", True),
        "booksForKids": bool(kids),
        "kids": [{**kids, "guardianConsent": True}] if kids else [],
    }
    if roles.get("level") is not None:
        body["level"] = roles["level"]
    done = await call(actor, "completeOnboarding", body)
    return done["actor"]


async def actor_by_phone(phone: str) -> Any:
    found = await db.db.query(USER_BY_PHONE, [phone])
    if not found:
        raise RuntimeError("Run the seed first.")
    return await load_actor(db.db, found[0]["id"])


async def seed_people(state: dict[str, Any]) -> None:
    alex = await person("alex@demo.vamoverse.app", "Alex Rivera", "+14155550101", {"coaching": True, "level": {"utrSingles": 9.4, "ntrp": 5}})
    await db.db.query(
        PROVIDER_PAYOUT_HANDLES,
        [
            alex["providerId"],
            "https://venmo.com/code?user_id=3141592653589793238&created=1732500000",
            "https://enroll.zellepay.com/qr-codes?data=eyJuYW1lIjoiQWxleCBSaXZlcmEiLCJ0b2tlbiI6ImFsZXhAZGVtby52YW1vdmVyc2UuYXBwIiwiYWN0aW9uIjoicGF5bWVudCJ9",
        ],
    )
    sam = await person("sam@demo.vamoverse.app", "Sam Okafor", "+14155550102", {"hitting": True, "level": {"utrSingles": 10.5, "utrProfileId": "2547893"}})
    maya = await person("maya@demo.vamoverse.app", "Maya Chen", "+14155550103", {"level": {"ntrp": 3.5}})
    sarah = await person("sarah@demo.vamoverse.app", "Sarah Patel", "+14155550104", {"level": {"ntrp": 3.5}})
    dave = await person(
        "dave@demo.vamoverse.app",
        "Dave Kim",
        "+14155550105",
        {"playsTennis": False, "kid": {"displayName": "Mia Kim", "birthDate": born(8, 80), "gender": "female", "level": {"tier": "orange_ball"}}},
    )
    ken = await person(
        "ken@demo.vamoverse.app",
        "Ken Ito",
        "+14155550107",
        {"playsTennis": False, "kid": {"displayName": "Kai Ito", "birthDate": born(13, 130), "gender": "male", "level": {"tier": "green_ball"}}},
    )
    lee = await account(ids.new_id("usr"), "lee@demo.vamoverse.app", "Lee Park", "+14155550106")
    await db.db.query(LEE_ONBOARDED, [lee["userId"]])
    async with tx() as t:
        await claim_username(t, lee["userId"], "Lee Park")
    async with tx() as t:
        await set_username(t, alex["userId"], "alexrivera.tennis")
    await db.db.query(CITY_BY_NAME)
    await db.db.query(KEN_UTR)
    await account(ids.new_id("usr"), "newbie@demo.vamoverse.app", "Nico Newbie", "+14155550108")
    for p in [alex, sam]:
        await call(p, "connectPayouts", {})
        await simulate_connect(p["providerId"])
    await db.db.query(PROVIDER_VERIFIED, [alex["providerId"]])

    state["alex"] = alex
    state["sam"] = sam
    state["maya"] = maya
    state["sarah"] = sarah
    state["dave"] = dave
    state["ken"] = ken
    state["lee"] = lee


async def seed_juniors(state: dict[str, Any]) -> None:
    alex, dave, ken, maya = (state[key] for key in ("alex", "dave", "ken", "maya"))
    private_lesson = state["private_lesson"]
    court = state["court"]
    noah = await call(
        dave,
        "addJunior",
        {"displayName": "Noah Kim", "birthDate": born(10, 100), "gender": "male", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    leo = await call(
        dave,
        "addJunior",
        {"displayName": "Leo Kim", "birthDate": born(12, 150), "gender": "male", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    kai = next(p for p in (await call(ken, "listPlayers", {}))["items"] if p["displayName"] == "Kai Ito")
    ren = await call(
        ken,
        "addJunior",
        {"displayName": "Ren Ito", "birthDate": born(12, 30), "gender": "male", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    siblings = await call(
        alex,
        "createOffering",
        {
            "holidays": "keep",
            "kind": "semi_private",
            "title": "Junior small group",
            "capacity": 2,
            "audience": "juniors",
            "priceCents": 6000,
            "methods": ["venmo", "zelle", "cash"],
            "courtId": court["id"],
            "startDate": days_from_today(4),
            "startTime": "10:30",
            "durationMinutes": 60,
            "allowOverlap": True,
        },
    )
    await call(ken, "createBooking", {"sessionId": siblings["sessionId"], "playerIds": [kai["id"], ren["id"]], "method": "venmo"})
    await db.db.query(CLEAR_JUNIOR_TIER, [noah["id"]])
    [mia_session] = await db.db.query(MIA_SESSION, [private_lesson["offering"]["id"], "America/Los_Angeles"])
    mia_id = next(p for p in (await call(dave, "listPlayers", {}))["items"] if p["displayName"] == "Mia Kim")["id"]
    await call(dave, "createBooking", {"sessionId": mia_session["id"], "playerIds": [mia_id], "method": "venmo"})
    [invite_row] = await db.db.query(PROVIDER_INVITE, [alex["providerId"]])
    for who, player_id in [(dave, leo["id"]), (maya, maya["playerId"])]:
        with suppress(Exception):
            await call(who, "joinCoach", {"code": invite_row["invite_code"], "playerId": player_id})

    state["leo"] = leo
    state["kai"] = kai
    state["ren"] = ren
