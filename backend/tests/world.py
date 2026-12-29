import base64
from datetime import UTC, date, datetime, timedelta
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


def new_phone() -> str:
    return f"+1628{5_550_000 + next(_numbers)}"


async def _signed_up(name: str) -> Actor:
    phone = new_phone()
    made = await ensure_actor(db.db, {"id": ids.new_id("usr"), "email": f"person{phone[-7:]}@example.com", "name": name})
    await db.db.query("UPDATE users SET phone = $2, phone_verified_at = now(), password_set_at = now() WHERE id = $1", [made["userId"], phone])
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


async def hitter(name: str = "Sam Okafor") -> Actor:
    return await _onboarded(name, {"playsTennis": False, "offersCoaching": False, "offersHitting": True})


LA = ZoneInfo("America/Los_Angeles")


def now_utc() -> datetime:
    return clock.now()


def now_la() -> datetime:
    return clock.now().astimezone(LA)


def _today() -> date:
    return now_la().date()


def today() -> str:
    return _today().isoformat()


def in_days(days: int) -> str:
    return (_today() + timedelta(days=days)).isoformat()


def current_year() -> int:
    return _today().year


def api_weekday(day: str) -> int:
    return date.fromisoformat(day).isoweekday() % 7


def weekday_in(days: int) -> int:
    return api_weekday(in_days(days))


def next_weekday(weekday: int) -> str:
    return in_days((weekday - weekday_in(0) + 7) % 7 or 7)


def day_name_in(days: int) -> str:
    return ("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")[weekday_in(days)]


def day_text(days: int) -> str:
    return (_today() + timedelta(days=days)).strftime("%a, %b %-d")


def where_it_is_noon() -> tuple[str, datetime]:
    zone = f"Etc/GMT{clock.now().hour - 12:+d}"
    return zone, clock.now().astimezone(ZoneInfo(zone)).replace(tzinfo=None)


def la_stamp(day: str, clock_time: str) -> str:
    return f"{day} {clock_time} America/Los_Angeles"


def utc_stamp(day: str, clock_time: str) -> str:
    return datetime.fromisoformat(f"{day} {clock_time}").replace(tzinfo=LA).astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S")


def _next_sunday_of(month: int, week: int) -> str:
    first_days = [date(_today().year + later, month, 1) for later in (0, 1)]
    sundays = [first + timedelta(days=(6 - first.weekday()) % 7 + 7 * (week - 1)) for first in first_days]
    return next(day for day in sundays if day > _today()).isoformat()


def next_spring_forward() -> str:
    return _next_sunday_of(3, 2)


def next_fall_back() -> str:
    return _next_sunday_of(11, 1)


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
