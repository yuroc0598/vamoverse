from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import TYPE_CHECKING, Any

from app.core import clock, numbers, text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.bookings.repo import records as repo
from app.domains.bookings.service.links import booking_path
from app.domains.notifications.service.outbox import enqueue
from app.domains.schedule.repo.sessions import HOSTED_EVENT_DAY_SQL
from app.domains.schedule.service.sessions import require_session
from app.shared.names import first_name
from app.shared.time import format_date_time, format_time
from app.shared.wording import ADMIT_COPY, ERROR_REASONS

if TYPE_CHECKING:
    from app.domains.bookings.types import BookedSession, Booking, BookingLite, BookingStatus, LockedBooking, Payable, PayableKwargs, PaymentStatus
    from app.domains.payments.types import PayChoice
    from app.domains.schedule.types import SessionView
    from app.domains.settlement.types import Effects


def no_effects() -> Effects:
    return {"refunds": [], "charges": []}


def booked_session_row(session: SessionView) -> BookedSession:
    return {
        "id": session["id"],
        "startsAt": session["startsAt"],
        "endsAt": session["endsAt"],
        "timezone": session["timezone"],
        "priceCents": session["priceCents"],
    }


def add_effects(into: Effects, more: Effects) -> Effects:
    into["refunds"].extend(more["refunds"])
    into["charges"].extend(more["charges"])
    extra_checkouts = more.get("checkouts")
    if extra_checkouts:
        into["checkouts"] = [*(into.get("checkouts") or []), *extra_checkouts]
    extra_day_before = more.get("dayBeforeBookingIds")
    if extra_day_before:
        into["dayBeforeBookingIds"] = [*(into.get("dayBeforeBookingIds") or []), *extra_day_before]
    undecided = more.get("undecidedMoves")
    if undecided:
        into["undecidedMoves"] = [*(into.get("undecidedMoves") or []), *undecided]
    return into


HOLD_MS = 30 * 60_000

OFFER_MS = 12 * 3_600_000


def as_dt(at: str | datetime) -> datetime:
    if isinstance(at, datetime):
        return at
    return datetime.fromisoformat(at)


async def get_booking(db: Db, booking_id: str, *, for_update: bool | None = None) -> Booking | None:
    return await maybe_one(db, repo.GET_BOOKING_FOR_UPDATE if for_update else repo.GET_BOOKING, [booking_id])


async def require_booking(db: Db, booking_id: str, *, for_update: bool | None = None) -> Booking:
    booking = await get_booking(db, booking_id, for_update=for_update)
    if booking is None:
        raise fail.not_found("Booking")
    return booking


async def lock_session(t: Db, session_id: str) -> SessionView:
    await t.query(repo.LOCK_SESSION_ADVISORY, [session_id])
    await t.query(repo.LOCK_SESSION_ROW, [session_id])
    return await require_session(t, session_id)


async def lock_booking(t: Db, booking_id: str, provider_id: str | None = None) -> LockedBooking:
    first = await require_booking(t, booking_id)
    if provider_id and first["providerId"] != provider_id:
        raise fail.not_found("Booking")
    await t.query(repo.LOCK_PROVIDER, [first["providerId"]])
    current = await require_booking(t, booking_id)
    session = await lock_session(t, current["sessionId"])
    booking = await require_booking(t, booking_id, for_update=True)
    if booking["sessionId"] != session["id"]:
        raise fail.conflict("This booking just changed. Please try again.")
    return {"session": session, "booking": booking}


async def lock_own_booking(t: Db, provider_id: str, booking_id: str) -> Booking:
    booking = await require_booking(t, booking_id, for_update=True)
    if booking["providerId"] != provider_id:
        raise fail.not_found("Booking")
    return booking


async def close_booking(t: Db, booking_id: str, status: BookingStatus, payment_status: PaymentStatus, cancelled_by: str | None = None) -> None:
    await t.query(repo.CLOSE_BOOKING, [booking_id, status, payment_status, cancelled_by])


async def _has_booked_overlap(t: Db, provider_id: str, starts_at: datetime, ends_at: datetime, exclude_session_id: str) -> bool:
    await t.query(repo.LOCK_PROVIDER, [provider_id])
    found = await maybe_one(
        t,
        repo.overlap_sql(HOSTED_EVENT_DAY_SQL("$1", "$3", "$4")),
        [provider_id, exclude_session_id, starts_at, ends_at],
    )
    return found is not None


async def clash_text(db: Db, session: SessionView, name: str) -> str | None:
    if session["capacity"] != 1:
        return None
    other = await maybe_one(db, repo.CLASH, [session["providerId"], session["id"], session["startsAt"], session["endsAt"]])
    if other is None:
        return None
    return text.fill(
        ADMIT_COPY["clash"],
        other=other["player"],
        time=format_time(other["startsAt"], session["timezone"]),
        date=format_date_time(other["startsAt"], session["timezone"], {"hour": None, "minute": None}),
        name=name,
    )


async def one_on_one_clash(t: Db, session: SessionView) -> bool:
    if session["capacity"] != 1:
        return False
    return await _has_booked_overlap(t, session["providerId"], session["startsAt"], session["endsAt"], session["id"])


async def seat_genders(t: Db, session_id: str) -> list[str | None]:
    rows = await t.query(repo.SEAT_GENDERS, [session_id, clock.business_now()])
    return [r["gender"] for r in rows]


def when(session: SessionView) -> str:
    return format_date_time(session["startsAt"], session["timezone"])


def expired_offer_tap_message(player_name: str) -> str:
    name = first_name(player_name)
    return f"{name}’s offer expired, so {name} isn’t on the waitlist any more."


def dead_offer(booking: Mapping[str, Any] | None, started: bool) -> bool:
    if booking is None or booking["status"] not in ("offered", "expired") or started:
        return False
    if booking["status"] == "expired":
        return True
    exp = booking["offerExpiresAt"]
    return exp is not None and clock.ms(as_dt(exp)) <= clock.ms(clock.business_now())


async def notify_booker(t: Db, booking: Mapping[str, Any], kind: str, title: str, body: str, dedupe: str | None = None) -> None:
    await enqueue(
        t,
        {"userId": booking["bookedByUserId"], "kind": kind, "title": title, "body": body, "link": booking_path(booking["id"]), "dedupeKey": dedupe},
    )


async def notify_provider(t: Db, session: SessionView, kind: str, title: str, body: str, dedupe: str | None = None) -> None:
    await enqueue(
        t,
        {"userId": session["providerUserId"], "kind": kind, "title": title, "body": body, "link": f"/sessions/{session['id']}", "dedupeKey": dedupe},
    )


def assert_not_started(session: SessionView) -> None:
    if clock.ms(as_dt(session["startsAt"])) <= clock.ms(clock.business_now()):
        if session["kind"] == "hitting":
            raise fail.conflict("This session has already started.", {"reason": "lesson_started"})
        raise fail.conflict(ERROR_REASONS["lesson_started"], {"reason": "lesson_started"})


INVITE_CONFIRM_BEFORE_MS = 24 * 3_600_000

INVITE_REMINDER_BEFORE_MS = 48 * 3_600_000


def invite_expiry(session: SessionView, now: int | None = None) -> datetime:
    if now is None:
        now = clock.ms(clock.business_now())
    start = clock.ms(as_dt(session["startsAt"]))
    day_before = start - INVITE_CONFIRM_BEFORE_MS
    if day_before >= now + HOLD_MS:
        return clock.from_ms(min(start, day_before))
    return clock.from_ms(min(start, max(now + HOLD_MS, start - 2 * 3_600_000)))


async def set_choice(t: Db, booking_id: str, choice: PayChoice) -> None:
    await t.query(repo.SET_CHOICE, [booking_id, choice["payMethod"], choice.get("cardTiming")])


def choice_of(b: Booking) -> PayChoice:
    return {"payMethod": b["payMethod"], "cardTiming": b["cardTiming"]}


def booking_lite(b: Booking) -> BookingLite:
    return {"id": b["id"], "providerId": b["providerId"], "playerId": b["playerId"], "playerName": b["playerName"], "bookedByUserId": b["bookedByUserId"]}


def payable(session: SessionView) -> Payable:
    return {"priceCents": session["priceCents"], "methods": session["methods"], "cardTiming": session["cardTiming"], "takesCards": session["takesCards"]}


def payable_kwargs(session: SessionView) -> PayableKwargs:
    return {
        "price_cents": session.get("priceCents", 0),
        "methods": session.get("methods", []),
        "card_timing": session.get("cardTiming"),
        "takes_cards": session.get("takesCards", False),
    }


def pct(cents: int, percent: int) -> int:
    return numbers.round_half_up(cents * percent / 100)


def short_time(at: datetime, tz: str) -> str:
    return format_time(at, tz).replace(" ", " ").replace(":00 ", " ", 1)


async def whose_booking(t: Db, booking: Booking) -> str:
    if not booking["playerId"]:
        return "your"
    owner = await maybe_one(t, repo.PLAYER_USER_BY_ID, [booking["playerId"]])
    if owner is not None and owner["userId"] == booking["bookedByUserId"]:
        return "your"
    return f"{first_name(booking['playerName'])}’s"


async def is_weekly(t: Db, offering_id: str | None) -> bool:
    if not offering_id:
        return False
    row = await maybe_one(t, repo.IS_WEEKLY, [offering_id])
    return bool(row and row["weekly"])


BALANCE_STATUSES = (
    "confirmed",
    "attended",
    "late_cancelled",
    "no_show",
)
