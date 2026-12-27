from __future__ import annotations

from datetime import UTC, datetime
from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import AppError, fail
from app.core.numbers import round_half_up
from app.domains.accounts.service import players as players_svc
from app.domains.availability.service import derive as derive_svc
from app.domains.availability.service import open as open_svc
from app.domains.availability.service import slot_token as slot_svc
from app.domains.bookings.repo import book_time as repo
from app.domains.bookings.service import checkout as checkout_svc
from app.domains.bookings.service import links, move_views, records
from app.domains.bookings.service import placing as placing_svc
from app.domains.bookings.service import prepaid as prepaid_svc
from app.domains.bookings.service.access import require_level
from app.domains.bookings.service.quote_terms import shown_slot_terms, slot_terms_version
from app.domains.bookings.types import SeatAsk
from app.domains.coaches.service import courts as courts_svc
from app.domains.coaches.service import setup as setup_svc
from app.domains.payments.service import payhow as payhow_svc
from app.domains.payments.service.quote_lines import booking_rule_lines
from app.domains.schedule.service import offerings as offerings_svc
from app.domains.schedule.service import sessions as sessions_svc
from app.domains.schedule.service import virtual as virtual_svc
from app.domains.students.service import blocks as blocks_svc
from app.shared import time
from app.shared.names import first_name
from app.shared.time import today_in
from app.shared.wording import ERROR_REASONS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, Player
    from app.domains.availability.types import DayRange
    from app.domains.bookings.schemas import OpenTimeBooking
    from app.domains.bookings.types import BookedSession, Booking, FamilyBooked, OfferingSpec, PendingMoveAsk, PlaceResult, SlotClaims
    from app.domains.coaches.types import Court
    from app.domains.schedule.types import Offering
    from app.shared.types import PayMethod


class _ReplayError(Exception):
    def __init__(self, booking_id: str) -> None:
        super().__init__(booking_id)
        self.booking_id = booking_id


class _UnavailableError(Exception):
    pass


def _unavailable(next_available_date: str | None) -> AppError:
    return fail.conflict(
        "That time was just taken. Pick another time.",
        {"reason": "time_unavailable", "nextAvailableDate": next_available_date},
    )


def _ms(value: str | datetime) -> int:
    return clock.ms(_parse_instant(value) if isinstance(value, str) else value)


def _parse_instant(value: str | datetime) -> datetime:
    if isinstance(value, datetime):
        return value
    text = str(value)
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    parsed = datetime.fromisoformat(text)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed


async def _next_open(db: Db, actor: Actor, claims: SlotClaims, now: datetime) -> str | None:
    try:
        row = await maybe_one(db, repo.PROVIDER_SLUG, [claims["p"]])
        slug = row["slug"] if row else None
        if not slug:
            return None
        result = await open_svc.open_availability(db, actor, slug, claims["r"], days=42, now=now)
        return result.get("nextAvailableDate")
    except Exception:
        return None


async def _booked_sessions(db: Db, bookings: list[Booking]) -> list[BookedSession]:
    out: list[BookedSession] = []
    for booking in bookings:
        out.append(records.booked_session_row(await sessions_svc.require_session(db, booking["sessionId"])))
    return out


def _output(booking: Booking, checkout_url: str | None, message: str, pending: PendingMoveAsk | None, sessions: list[BookedSession]) -> FamilyBooked:
    status = booking.get("status")
    return {
        "reported": None,
        "pendingMoveAsk": pending,
        "order": None,
        "booking": booking,
        "bookings": [booking],
        "sessions": sessions,
        "checkoutBookingIds": [booking["id"]] if checkout_url else [],
        "waitlisted": [booking] if status == "waitlisted" else [],
        "requested": [booking] if status == "requested" else [],
        "message": message,
        "checkoutUrl": checkout_url,
        "manageUrl": links.booking_path(booking["id"]),
    }


def _offering_spec(claims: SlotClaims, methods: list[str], court_id: str, player: Player, part_date: str, part_time: str) -> OfferingSpec:
    return {
        "kind": claims["r"],
        "title": "Paid hitting" if claims["r"] == "hitting" else "Private lesson",
        "capacity": 1,
        "priceCents": claims["$"],
        "methods": methods if claims["$"] > 0 else [],
        "cardTiming": "day_before" if claims["$"] > 0 and "card" in methods else None,
        "acceptsCredits": claims["$"] > 0,
        "audience": "juniors" if player.get("guardianUserId") else "adults",
        "visibility": "invite",
        "courtId": court_id,
        "startDate": part_date,
        "startTime": part_time[:5],
        "durationMinutes": claims["m"],
        "slotsPerDay": 1,
    }


async def _make_booking(t: Db, offering: Offering, player: Player, actor: Actor, use_credit: bool, method: PayMethod | None) -> PlaceResult:
    await t.query(repo.MARK_BOOKED_FROM_AVAILABILITY, [offering["id"]])
    rows = await t.query(repo.FIRST_SESSION_ID, [offering["id"]])
    session = await records.lock_session(t, rows[0]["id"])
    take_credit = (
        bool(use_credit) and session.get("priceCents", 0) > 0 and (not method or await prepaid_svc.prepaid_balance(t, actor.get("userId", ""), session) > 0)
    )
    if take_credit:
        prepaid_svc.require_prepaid_choice(session, method, True)
    return await placing_svc.place_booking(
        t,
        ask=SeatAsk(session=session, player=player, booked_by_user_id=actor.get("userId", ""), method=method),
        use_credit=take_credit,
    )


async def _slot_covered(t: Db, claims: SlotClaims, part_date: str, court_id: str, start: datetime, end: datetime, now: datetime) -> bool:
    span: DayRange = {"from_": part_date, "to": part_date, "role": claims["r"]}
    read = await derive_svc.read_availability(t, claims["p"], span, now)
    days = read.get("days", [])
    day = days[0] if days else None
    if not day or day.get("state") != "known":
        return False
    for o in day.get("occurrences", []):
        oc = o.get("court", {})
        if oc.get("state") == "resolved" and oc.get("id") == court_id:
            for f in o.get("fragments", []):
                if f.get("bookable") and _ms(f["startsAt"]) <= clock.ms(start) and _ms(f["endsAt"]) >= clock.ms(end):
                    return True
    return False


async def _check_slot(t: Db, claims: SlotClaims, player: Player, court_id: str, start: datetime, part_date: str, part_time: str, now: datetime) -> None:
    await t.query(repo.ADVISORY_LOCK, [claims["p"]])
    again = await maybe_one(t, repo.replay(repo.GONE), [claims["p"], claims["s"], claims["e"], player["id"]])
    if again:
        raise _ReplayError(again["id"])
    await virtual_svc.release_empty_virtual(t, claims["p"])
    live = await open_svc.provider_terms(t, claims["p"])
    role = open_svc.terms_for(live, claims["r"], junior=players_svc.junior_for_price(player, today_in(live["timezone"], now)))
    if not role.get("offered") or role.get("minutes") != claims["m"] or role.get("priceCents") != claims["$"]:
        raise _UnavailableError()
    if clock.ms(start) <= clock.ms(now) or part_time[3:5] != "00":
        raise _UnavailableError()
    if not await _slot_covered(t, claims, part_date, court_id, start, _parse_instant(claims["e"]), now):
        raise _UnavailableError()


async def _refuse_changed_terms(t: Db, claims: SlotClaims, terms_version: str | None) -> None:
    if terms_version is None:
        return
    live = await open_svc.provider_terms(t, claims["p"])
    paid = await payhow_svc.get_paid(t, claims["p"])
    timing = "day_before" if "card" in [m["method"] for m in paid.get("methods", []) if m.get("on")] else None
    now_version = slot_terms_version(live["cancelWindowHours"], live["lateCancelFeePct"], claims["$"], claims["m"], timing)
    if terms_version == now_version:
        return
    price = claims["$"]
    now_terms = {
        "windowHours": live["cancelWindowHours"],
        "feePct": live["lateCancelFeePct"],
        "feeCents": round_half_up(price * live["lateCancelFeePct"] / 100),
    }
    coach = first_name(await blocks_svc.provider_display_name(t, claims["p"]))
    shown = shown_slot_terms(terms_version)
    if shown is None:
        lines = ["The cancellation terms changed. Check them again.", "Nothing was booked or charged."]
        raise fail.conflict(lines[0], {"reason": "terms_changed", "was": None, "now": now_terms, "lines": lines, "termsVersion": now_version})
    was = {"windowHours": shown["windowHours"], "feePct": shown["feePct"], "feeCents": round_half_up(price * shown["feePct"] / 100)}
    old = {"windowHours": shown["windowHours"], "feePct": shown["feePct"], "price": price}
    new = {"windowHours": live["cancelWindowHours"], "feePct": live["lateCancelFeePct"], "price": price}
    changed = booking_rule_lines(old, new, coach) or ["The cancellation terms changed. Check them again."]
    lines = [*changed, "Nothing was booked or charged."]
    raise fail.conflict(lines[0], {"reason": "terms_changed", "was": was, "now": now_terms, "lines": lines, "termsVersion": now_version})


async def book_open_time(db: Db, actor: Actor, wish: OpenTimeBooking) -> FamilyBooked:
    now = clock.business_now()
    raw = slot_svc.read_slot(wish.slot_token)
    if not raw:
        raise _unavailable(None)
    claims: SlotClaims = {"p": raw["p"], "r": raw["r"], "s": raw["s"], "e": raw["e"], "m": raw["m"], "$": raw["$"], "c": raw.get("c")}
    if actor.get("providerId") == claims["p"]:
        raise fail.forbidden(ERROR_REASONS["own_session"], {"reason": "own_session"})
    player_id = wish.player_id if wish.player_id is not None else actor.get("playerId")
    assert player_id is not None
    player = await players_svc.require_managed_player(db, actor, player_id)
    require_level(player)
    await blocks_svc.require_not_blocked(db, claims["p"], actor.get("userId", ""))
    terms = await open_svc.provider_terms(db, claims["p"])
    if await blocks_svc.either_blocked(db, actor.get("userId", ""), terms["userId"]):
        raise fail.forbidden()
    if player.get("guardianUserId") and terms["safety"] != "verified":
        coach = first_name(await blocks_svc.provider_display_name(db, claims["p"]))
        raise fail.forbidden(f"{coach} can’t teach players under 18 yet.", {"reason": "safety_required"})
    await setup_svc.require_can_take_bookings(db, claims["p"], claims["$"])
    paid = await payhow_svc.get_paid(db, claims["p"])
    methods = [m["method"] for m in paid.get("methods", []) if m.get("on")]
    courts = await courts_svc.list_courts(db, claims["p"])
    wanted = claims.get("c")
    court: Court | None = next((x for x in courts if slot_svc.court_tag(x["id"]) == wanted), None) if wanted else None
    if not court:
        raise _unavailable(await _next_open(db, actor, claims, now))
    court_id: str = court["id"]
    zone_rows = await maybe_one(db, repo.PROVIDER_TIMEZONE, [claims["p"]])
    assert zone_rows is not None
    zone = zone_rows["timezone"]
    start = _parse_instant(claims["s"])
    parts = time.zoned_parts(start, zone)
    part_date = str(parts["date"])
    part_time = str(parts["time"])
    spec = _offering_spec(claims, methods, court_id, player, part_date, part_time)

    locked = False

    async def make(t: Db, offering: Offering) -> PlaceResult:
        return await _make_booking(t, offering, player, actor, wish.use_credit, wish.method)

    async def check(t: Db) -> None:
        nonlocal locked
        locked = True
        await _check_slot(t, claims, player, court_id, start, part_date, part_time, now)
        await _refuse_changed_terms(t, claims, wish.terms_version)

    try:
        made = await offerings_svc.create_offering(db, claims["p"], spec, make, check)
        placed = made["extra"]
        checkout_url = await checkout_svc.booking_checkout_url(db, placed["booking"]["id"]) if placed["paymentId"] else None
        asked = await move_views.open_change_for_booking(db, placed["booking"].get("sessionId", ""))
        return _output(
            placed["booking"],
            checkout_url,
            placed["message"],
            {"changeId": asked["id"]} if asked else None,
            await _booked_sessions(db, [placed["booking"]]),
        )
    except _ReplayError as error:
        booking = await records.require_booking(db, error.booking_id)
        pending = await maybe_one(db, repo.PENDING_CHECKOUT, [booking["id"]])
        asked = await move_views.open_change_for_booking(db, booking.get("sessionId", ""))
        return _output(
            booking,
            await checkout_svc.booking_checkout_url(db, booking["id"]) if pending else None,
            "Already booked.",
            {"changeId": asked["id"]} if asked else None,
            await _booked_sessions(db, [booking]),
        )
    except _UnavailableError:
        raise _unavailable(await _next_open(db, actor, claims, now)) from None
    except AppError:
        if not locked:
            raise _unavailable(await _next_open(db, actor, claims, now)) from None
        raise
