import base64
from datetime import date, timedelta
from itertools import count
from typing import Any
from zoneinfo import ZoneInfo

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core import clock, db, ids
from app.domains.accounts.family_schemas import NewJunior, OnboardingData
from app.domains.accounts.service.accounts import ensure_actor, load_actor
from app.domains.accounts.service.guardians import add_junior
from app.domains.accounts.service.onboarding import complete_onboarding
from app.domains.accounts.types import Actor
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service.booking import book
from app.domains.connections.service import qr_code
from app.domains.connections.service.connections import block_request_in_tx, request_connection
from app.domains.events.schemas import NewEvent
from app.domains.events.service.family import register_family
from app.domains.events.service.host_events import create_event, publish_event
from app.domains.events.signup_schemas import NewRegistration
from app.domains.schedule.schemas import NewOffering
from app.domains.schedule.service.offering_create import create_offering_flow

_numbers = count(1)


async def _signed_up(name: str) -> Actor:
    number = next(_numbers)
    made = await ensure_actor(db.db, {"id": ids.new_id("usr"), "email": f"person{number}@example.com", "name": name})
    await db.db.query("UPDATE users SET phone = $2, phone_verified_at = now(), password_set_at = now() WHERE id = $1", [made["userId"], f"+1628555{number:04}"])
    actor = await load_actor(db.db, made["userId"])
    assert actor is not None
    return actor


async def _onboarded(name: str, picks: dict[str, Any]) -> Actor:
    answers = OnboardingData.model_validate({"displayName": name, "adult": True, **picks})
    return (await complete_onboarding(db.db, await _signed_up(name), answers, None))["actor"]


async def player(name: str = "Maya Chen") -> Actor:
    return await _onboarded(name, {"playsTennis": True, "level": {"tier": "intermediate"}})


async def coach(name: str = "Alex Rivera") -> Actor:
    actor = await _onboarded(name, {"playsTennis": False, "offersCoaching": True})
    await db.db.query("UPDATE providers SET pay_setup_at = now(), takes_cash = true WHERE id = $1", [actor["providerId"]])
    return actor


_PACIFIC = ZoneInfo("America/Los_Angeles")


def _today() -> date:
    return clock.now().astimezone(_PACIFIC).date()


def in_days(days: int) -> str:
    return (_today() + timedelta(days=days)).isoformat()


def current_year() -> int:
    return _today().year


def weekday_in(days: int) -> int:
    return (_today() + timedelta(days=days)).isoweekday() % 7


def day_name_in(days: int) -> str:
    return ("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")[weekday_in(days)]


def printed_qr(user_id: str) -> str:
    nonce = b"0123456789ab"
    sealed = AESGCM(qr_code._key()).encrypt(nonce, user_id.encode(), b"vamo-adult-qr-v1")
    return "q1_" + base64.urlsafe_b64encode(nonce + sealed).rstrip(b"=").decode()


async def block(blocker: Actor, blocked: Actor) -> None:
    asked = await request_connection(db.db, blocked, blocker["userId"], None)
    async with db.tx() as t:
        await block_request_in_tx(t, blocker, asked["requestId"], None)


async def lesson(teacher: Actor, **changes: Any) -> Any:
    wish = {
        "kind": "group",
        "title": "Clinic",
        "capacity": 2,
        "priceCents": 0,
        "startDate": in_days(2),
        "startTime": "18:00",
        "durationMinutes": 60,
        "allowOverlap": True,
        "holidays": "keep",
    }
    assert teacher["providerId"] is not None
    return await create_offering_flow(db.db, teacher["providerId"], teacher["userId"], NewOffering.model_validate({**wish, **changes}))


async def booked(person: Actor, session_id: str, **wish: Any) -> Any:
    return await book(db.db, person, NewBooking.model_validate({"sessionId": session_id, **wish}), ids.new_id("ord"))


async def camp(teacher: Actor, **changes: Any) -> Any:
    wish = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Summer Camp",
        "capacity": 20,
        "schedule": {"startDate": in_days(2), "endDate": in_days(4), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": [],
        "options": [{"label": "Whole camp", "priceCents": 0}],
    }
    assert teacher["providerId"] is not None
    made = await create_event(db.db, teacher["providerId"], teacher, NewEvent.model_validate({**wish, **changes}))
    await publish_event(db.db, teacher, made["event"]["id"])
    return made


async def registered(person: Actor, event: Any, **wish: Any) -> Any:
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
    entry = NewRegistration.model_validate({"optionId": event["options"][0]["id"], "playerId": mine["id"], "photoConsent": True, **wish})
    return await register_family(db.db, person, event["event"]["id"], entry, ids.new_id("ord"), None)


async def junior(parent: Actor, name: str, birth_year: int) -> Any:
    wish = NewJunior.model_validate({"displayName": name, "birthYear": birth_year, "guardianConsent": True})
    return await add_junior(db.db, parent, wish, None)
