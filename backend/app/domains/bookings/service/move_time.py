from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, tx
from app.core.errors import fail
from app.domains.accounts.service import players as players_svc
from app.domains.app_info.flags import report_v3_enabled
from app.domains.availability.service import derive as derive_svc
from app.domains.bookings.repo import commands as commands_repo
from app.domains.bookings.repo import move_time as repo
from app.domains.bookings.service import eligibility as elig_svc
from app.domains.bookings.service import records, terms
from app.domains.bookings.service.access import require_player_side
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.calendar.service import calendar_text as cal_text
from app.domains.coaches.service import hours as hours_svc
from app.domains.coaches.service import profile as profile_svc
from app.domains.payments.service import direct as pay_direct
from app.domains.schedule.service.sessions import require_session
from app.domains.students.service import blocks as blocks_svc
from app.domains.students.service import students as students_svc
from app.shared import format, time
from app.shared.names import first_name
from app.shared.wording import MESSAGE_COPY, PICK_TIME_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, Player
    from app.domains.bookings.types import Booking, BusySpan, MoveAskCoach, MovedBooking, MoveTargets, MoveTime
    from app.domains.schedule.types import SessionView

LOOK_AHEAD_DAYS = 60
MAX_TIMES = 20


def _deadline_of(booking: Booking, session: SessionView) -> datetime:
    start_ms = clock.ms(session["startsAt"])
    if booking.get("movedByCoach"):
        return clock.from_ms(start_ms)
    return clock.from_ms(start_ms - session.get("cancelWindowHours", 0) * 3_600_000)


def _too_late(booking: Booking, session: SessionView) -> bool:
    return clock.ms(_deadline_of(booking, session)) <= clock.ms(clock.business_now())


async def _can_see(db: Db, session: SessionView, user_id: str) -> bool:
    if session.get("visibility") == "public":
        return True
    if session.get("visibility") == "clients":
        return await students_svc.is_client_user(db, session["providerId"], user_id)
    return False


async def _coach_busy(db: Db, booking: Booking) -> list[BusySpan]:
    now = clock.business_now()
    horizon = now + timedelta(days=LOOK_AHEAD_DAYS)
    coach_rows = await db.query(repo.COACH_USER, [booking.get("providerId")])
    coach = coach_rows[0] if coach_rows else None
    zone = await profile_svc.provider_time_zone(db, booking.get("providerId", ""))
    booked = await db.query(repo.BOOKED_SPANS, [booking.get("providerId"), booking.get("id"), now, horizon])
    hosted = await db.query(repo.HOSTED_SPANS, [now, horizon, booking.get("providerId")])
    off = await hours_svc.blocks_between(db, booking.get("providerId", ""), now, horizon, zone)
    personal = await derive_svc.personal_spans(db, coach["userId"], now, horizon) if coach else []
    seen: dict[str, BusySpan] = {}

    def add(s: datetime | None, e: datetime | None) -> None:
        if s is None or e is None:
            return
        start = clock.ms(s)
        end = clock.ms(e)
        if end > start:
            seen[f"{start}/{end}"] = {"start": start, "end": end}

    for b in booked:
        add(b["startsAt"], b["endsAt"])
    for b in hosted:
        add(b["startsAt"], b["endsAt"])
    for b in off:
        add(b.get("startsAt"), b.get("endsAt"))
    for b in personal:
        add(b.get("startsAt"), b.get("endsAt"))
    return list(seen.values())


async def _open_times(db: Db, booking: Booking, session_from: SessionView, player: Player | None, only_id: str | None = None) -> list[SessionView]:
    rows = await db.query(
        repo.OPEN_TIMES,
        [
            booking.get("providerId"),
            session_from.get("kind"),
            session_from.get("id"),
            booking.get("priceCents"),
            LOOK_AHEAD_DAYS,
            only_id,
            booking.get("playerId"),
            booking.get("bookedByUserId"),
            clock.business_now(),
            session_from.get("offeringId"),
        ],
    )
    busy = await _coach_busy(db, booking)
    out: list[SessionView] = []
    for s in rows:
        if s.get("seatsTaken", 0) >= s.get("capacity", 0):
            continue
        if booking.get("payMethod") and booking["payMethod"] not in (s.get("methods") or []):
            continue
        if not await _can_see(db, s, booking.get("bookedByUserId", "")):
            continue
        if player and not elig_svc.check_eligibility(s, player).get("ok"):
            continue
        start = clock.ms(s["startsAt"])
        end = clock.ms(s["endsAt"])
        if any(start < b["end"] and b["start"] < end for b in busy):
            continue
        out.append(s)
        if len(out) >= MAX_TIMES:
            break
    return out


async def move_targets(db: Db, booking: Booking, session: SessionView) -> MoveTargets:
    coach = first_name(session.get("providerName", ""))
    when = time.format_date_time(session["startsAt"], session["timezone"])
    player = await players_svc.get_player(db, booking["playerId"]) if booking["playerId"] else None
    who = first_name(booking.get("playerName", "")) if booking["playerId"] and (player or {}).get("userId") != booking.get("bookedByUserId") else "I"
    ask_coach: MoveAskCoach = {
        "label": text.fill(PICK_TIME_COPY["askCoach"], coach=coach),
        "target": {"providerId": session.get("providerId")},
        "draft": text.fill(PICK_TIME_COPY["draft"], coach=coach, who=who, when=when),
    }
    if booking.get("status") != "confirmed":
        return {
            "allowed": False,
            "reason": PICK_TIME_COPY["notBooked"],
            "deadlineText": None,
            "times": [],
            "askCoach": ask_coach,
            "cancelTerms": None,
        }
    if _too_late(booking, session):
        _claim_raw = await pay_direct.claim_for(db, "bookings", booking["id"])
        claim = pay_direct.sent_claim_of(_claim_raw) if _claim_raw else None
        money = await terms.booking_card(db, booking["id"])
        return {
            "allowed": False,
            "reason": text.fill(PICK_TIME_COPY["tooLate"], coach=coach),
            "deadlineText": None,
            "times": [],
            "askCoach": ask_coach,
            "cancelTerms": terms.cancellation_terms(
                booking,
                session,
                clock.ms(clock.business_now()),
                by_provider=False,
                claim=claim,
                card_fee_cents=money.get("cardFeeCents"),
            ),
        }
    times: list[MoveTime] = [
        {
            "sessionId": s["id"],
            "startsAt": s["startsAt"],
            "dayText": time.format_date_time(s["startsAt"], s["timezone"], {"hour": None, "minute": None}),
            "timeText": cal_text.time_range_text(s["startsAt"], s["endsAt"], s["timezone"]),
            "place": s.get("locationName"),
            "priceText": format.format_money(s.get("priceCents", 0)),
            "spotsText": (
                text.fill(PICK_TIME_COPY["spots"], n=str(s["capacity"] - s["seatsTaken"]), spots="spot" if s["capacity"] - s["seatsTaken"] == 1 else "spots")
                if s.get("capacity", 0) > 1
                else None
            ),
        }
        for s in await _open_times(db, booking, session, player)
    ]
    return {
        "allowed": True,
        "reason": None,
        "cancelTerms": None,
        "deadlineText": text.fill(PICK_TIME_COPY["until"], when=time.format_date_time(_deadline_of(booking, session), session["timezone"])),
        "times": times,
        "askCoach": ask_coach,
    }


async def move_to_time(t: Db, booking_id: str, session_id: str) -> MovedBooking:
    first = await records.require_booking(t, booking_id)
    await t.query(repo.ADVISORY_LOCK, [first.get("providerId")])
    current = await records.require_booking(t, booking_id)
    if current.get("sessionId") == session_id:
        sess = await records.lock_session(t, session_id)
        rows = await t.query(repo.MOVED_FROM, [booking_id])
        prev = rows[0] if rows else None
        prev_from = prev.get("from") if prev else None
        return {
            "booking": current,
            "message": PICK_TIME_COPY["alreadyThere"],
            "rescheduledFrom": time.format_date_time(prev_from, sess["timezone"]) if prev_from else None,
            "rescheduledBy": ("coach" if current.get("movedByCoach") else "family") if prev_from else None,
        }
    if current.get("sessionId") != first.get("sessionId"):
        raise fail.conflict(PICK_TIME_COPY["gone"], {"reason": "time_unavailable"})
    ordered = sorted([current.get("sessionId"), session_id])
    locked = {sid: await records.lock_session(t, sid) for sid in ordered}
    booking = await records.require_booking(t, booking_id, for_update=True)
    session_from = locked.get(booking.get("sessionId"))
    session_to = locked.get(session_id)
    if not session_from or not session_to:
        raise fail.conflict(PICK_TIME_COPY["gone"], {"reason": "time_unavailable"})
    if session_from.get("kind") == "group":
        raise fail.forbidden(
            text.fill(PICK_TIME_COPY["groupCoachOnly"], coach=first_name(session_from.get("providerName", ""))),
            {"reason": "group_coach_only"},
        )
    if session_to.get("offeringId") != booking.get("offeringId"):
        raise fail.conflict(
            text.fill(PICK_TIME_COPY["wrongClass"], title=session_from.get("title", "")),
            {"reason": "wrong_class"},
        )
    if booking.get("status") != "confirmed":
        raise fail.conflict(PICK_TIME_COPY["notBooked"], {"reason": "not_booked"})
    if _too_late(booking, session_from):
        raise fail.conflict(
            text.fill(PICK_TIME_COPY["tooLate"], coach=first_name(session_from.get("providerName", ""))),
            {"reason": "past_deadline"},
        )
    player = await players_svc.get_player(t, booking["playerId"]) if booking["playerId"] else None
    if not await _open_times(t, booking, session_from, player, session_id):
        raise fail.conflict(PICK_TIME_COPY["gone"], {"reason": "time_unavailable"})
    await t.query(repo.MOVE_BOOKING, [booking.get("id"), session_to.get("id"), session_to.get("offeringId"), session_from.get("startsAt")])
    await promote_waitlist(t, session_from)
    when_to = time.format_date_time(session_to["startsAt"], session_to["timezone"])
    await records.notify_provider(
        t,
        session_to,
        "booking.moved_by_player",
        text.fill(PICK_TIME_COPY["coachTitle"], name=booking.get("playerName", ""), when=when_to),
        text.fill(
            PICK_TIME_COPY["coachBody"], title=session_from.get("title", ""), when=time.format_date_time(session_from["startsAt"], session_from["timezone"])
        ),
        f"booking.moved_by_player:{booking.get('id')}:{session_to.get('id')}",
    )
    return {
        "booking": await records.require_booking(t, booking["id"]),
        "message": text.fill(PICK_TIME_COPY["done"], when=when_to, coach=first_name(session_from.get("providerName", ""))),
        "rescheduledFrom": time.format_date_time(session_from["startsAt"], session_from["timezone"]),
        "rescheduledBy": "family",
    }


async def list_move_targets(db: Db, actor: Actor, booking_id: str, link: str | None) -> MoveTargets:
    booking = await require_player_side(db, actor, booking_id, link, "pick another time")
    return await move_targets(db, booking, await require_session(db, booking.get("sessionId", "")))


async def move_booking(db: Db, actor: Actor, booking_id: str, session_id: str, link: str | None) -> MovedBooking:
    booking = await require_player_side(db, actor, booking_id, link, "pick another time")
    if report_v3_enabled():
        provider_user = await blocks_svc.provider_user_id(db, booking.get("providerId", ""))
        if booking.get("bookedByUserId") != provider_user and await blocks_svc.either_blocked(db, booking.get("bookedByUserId", ""), provider_user):
            rows = await db.query(commands_repo.PROVIDER_NAME_PARAM, [booking.get("providerId")])
            coach = rows[0] if rows else None
            raise fail.forbidden(
                text.fill(MESSAGE_COPY["cantBook"], name=(coach or {}).get("name") or "your coach"),
                {"reason": "blocked_pair"},
            )
    await blocks_svc.require_not_blocked(db, booking.get("providerId", ""), booking.get("bookedByUserId", ""))
    async with tx() as t:
        return await move_to_time(t, booking_id, session_id)
