from __future__ import annotations

import re
from collections.abc import Mapping
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any
from zoneinfo import ZoneInfo

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.core.text import fill
from app.domains.bookings.repo import owed as repo
from app.domains.bookings.repo import queries as queries_repo
from app.domains.bookings.service.booking_updates import post_dispute_update, post_invite_reminder_update, post_payment_remind_update
from app.domains.bookings.service.links import booking_path
from app.domains.bookings.service.records import as_dt
from app.domains.chat.service import payment_remind
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.service.direct import clear_claim_if_settled, paid_by_card_too_text, sent_claim_of
from app.domains.payments.service.orders import scheduled_charge_at
from app.domains.payments.service.reminder_rule import already_reminded, manual_reminder_open, reminded_line
from app.shared import fees
from app.shared.format import format_money
from app.shared.time import add_days, format_date_time, format_time, zoned_parts, zoned_to_utc
from app.shared.wording import INVITE_COPY, PAYMENT_REMINDER_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import BookingLite, OwedBooking, PlannedCharge, RemindNow
    from app.domains.notifications.types import NotificationInput
    from app.domains.payments.types import SentClaim
    from app.shared.fees import FeeBooking

REMINDER_DAYS = (1, 3, 7)

REMINDER_HOUR = "09:00"

MANUAL_GAP_MS = 24 * 3_600_000


async def failed_charge_at(db: Db, booking_id: str) -> datetime | None:
    row = await maybe_one(db, repo.FAILED_CHARGE_AT, [booking_id])
    return row["at"] if row else None


def cash_when(at: str | datetime, time_zone: str) -> str:
    instant = as_dt(at)
    minutes = instant.astimezone(ZoneInfo(time_zone)).minute
    return format_date_time(at, time_zone, {"month": None, "day": None, "minute": "2-digit" if minutes else None}).replace(",", "", 1).replace(" ", " ")


def pay_deadline(at: Mapping[str, Any], window_hours: float, method: str | None, card_timing: str | None = None) -> datetime:
    if method == "cash":
        return as_dt(at["startsAt"])
    if method == "card" and card_timing == "after_session":
        return as_dt(at["endsAt"]) + timedelta(hours=repo.CHARGE_AFTER_END_HOURS)
    starts_at = as_dt(at["startsAt"])
    return clock.from_ms(clock.ms(starts_at) - int(window_hours * 3_600_000))


def due_after_failure(deadline: datetime, failed_at: str | datetime | None) -> datetime:
    if failed_at is None:
        return deadline
    failed = as_dt(failed_at)
    return failed if clock.ms(failed) > clock.ms(deadline) else deadline


def scheduled_charge_for(o: Mapping[str, Any]) -> datetime | None:
    return scheduled_charge_at(
        {
            "plannedAt": o.get("plannedAt"),
            "cardSaved": o.get("cardSaved", False),
            "payMethod": o.get("payMethod"),
            "cardTiming": o.get("cardTiming"),
            "paymentStatus": o.get("paymentStatus", ""),
            "bookingStatus": o.get("status", ""),
            "startsAt": o.get("startsAt"),
            "endsAt": o.get("endsAt"),
            "cancelWindowHours": o.get("cancelWindowHours"),
        },
        clock.business_now(),
    )


async def voided_charge_of(db: Db, booking_id: str) -> PlannedCharge | None:
    row = await maybe_one(db, repo.VOIDED_CHARGE, [booking_id])
    if row is None:
        return None
    return {
        "amountCents": row["amountCents"],
        "processingFeeCents": row["feeCents"],
        "totalCents": row["amountCents"] + row["feeCents"],
        "chargeAt": row["chargeAt"],
    }


async def _planned_before_owed(db: Db, booking: Mapping[str, Any], session: Mapping[str, Any]) -> datetime | None:
    if booking.get("payMethod") != "card" or booking.get("paymentStatus") != "due" or booking.get("cardTiming") not in ("day_before", "after_session"):
        return None
    [card] = await db.query(queries_repo.PLANNED_CARD, [booking.get("id"), booking.get("bookedByUserId")])
    times = {"startsAt": session.get("startsAt"), "endsAt": session.get("endsAt")}
    return scheduled_charge_for({**booking, **card, **times, "cancelWindowHours": card["windowHours"]})


def _one_sums(row: Mapping[str, Any]) -> tuple[int, int]:
    price = row.get("priceCents") or 0
    taken = row.get("status") in ("confirmed", "attended")
    share: FeeBooking | None = {"priceCents": price, "feeShareCents": row.get("feeShareCents")} if taken else None
    return price, fees.card_fee_now(price, share)


async def _card_sums(db: Db, booking: Mapping[str, Any], card_cents: int, card_fee: int) -> tuple[int, int]:
    if card_cents > 0:
        return card_cents, card_fee
    rows: list[Mapping[str, Any]] = []
    if booking.get("orderId") and booking.get("sessionId"):
        rows = await db.query(repo.ORDER_DATE_DUE, [booking.get("orderId"), booking.get("sessionId")])
    if not rows:
        rows = [booking]
    amount = sum(_one_sums(row)[0] for row in rows)
    return amount, sum(_one_sums(row)[1] for row in rows)


async def planned_charge_of(
    db: Db, booking: Mapping[str, Any], session: Mapping[str, Any], owed_now: Mapping[str, Any] | None, card_cents: int, card_fee: int
) -> PlannedCharge | None:
    charge_at = scheduled_charge_for(owed_now) if owed_now else await _planned_before_owed(db, booking, session)
    if charge_at is not None:
        amount, fee = await _card_sums(db, booking, card_cents, card_fee)
        return {"amountCents": amount, "processingFeeCents": fee, "totalCents": amount + fee, "chargeAt": charge_at}
    if booking.get("status") == "cancelled":
        return await voided_charge_of(db, str(booking.get("id")))
    return None


def _at_placeholder(sql: str, param: str) -> str:
    return re.sub(r"\bnow\(\)", f"COALESCE({param}::timestamptz, now())", sql, flags=re.IGNORECASE)


async def list_owed(db: Db, provider_id: str, limit: int = 100, at: datetime | None = None) -> list[OwedBooking]:
    if at is None:
        return await db.query(repo.list_owed_sql(), [provider_id, limit])
    return await db.query(_at_placeholder(repo.list_owed_sql(), "$3"), [provider_id, limit, at])


async def list_upcoming_unpaid(db: Db, provider_id: str, limit: int = 100, at: datetime | None = None) -> list[OwedBooking]:
    if at is None:
        return await db.query(repo.list_upcoming_unpaid_sql(), [provider_id, limit])
    return await db.query(_at_placeholder(repo.list_upcoming_unpaid_sql(), "$3"), [provider_id, limit, at])


async def get_owed(db: Db, booking_id: str, at: datetime | None = None) -> OwedBooking | None:
    if at is None:
        return await maybe_one(db, repo.get_owed_sql(), [booking_id])
    return await maybe_one(db, _at_placeholder(repo.get_owed_sql(), "$2"), [booking_id, at])


def who_text(player_name: str, parent_name: str | None) -> str:
    if parent_name and parent_name != player_name:
        return f"{player_name} · parent {parent_name}"
    return player_name


def reminded_text(at: str | datetime | None, time_zone: str, now: datetime | None = None) -> str | None:
    return reminded_line(at, time_zone, now)


def reminded_today_error(last_reminded_at: str | datetime, time_zone: str, now: datetime | None = None) -> AppError:
    if now is None:
        now = clock.now()
    last = as_dt(last_reminded_at)
    next_allowed_at = clock.from_ms(clock.ms(last) + MANUAL_GAP_MS)
    time = format_time(next_allowed_at, time_zone)
    if zoned_parts(next_allowed_at, time_zone)["date"] == zoned_parts(now, time_zone)["date"]:
        message = fill(PAYMENT_REMINDER_COPY["againAt"], time=time)
    else:
        message = fill(
            PAYMENT_REMINDER_COPY["againOn"], date=format_date_time(next_allowed_at, time_zone, {"weekday": None, "hour": None, "minute": None}), time=time
        )
    return fail.conflict(message, {"reason": "reminded_today", "nextAllowedAt": next_allowed_at})


def can_remind(owed: Mapping[str, Any], now: int | None = None) -> bool:
    if now is None:
        now = clock.ms(clock.now())
    if not owed["playerOwes"]:
        return False
    return manual_reminder_open(owed["lastManualAt"])


def _reminder_text(o: OwedBooking) -> dict[str, str]:
    when = format_date_time(o["startsAt"], o["timezone"], {"hour": None, "minute": None})
    day = format_date_time(o["startsAt"], o["timezone"])
    claim = sent_claim_of(o)
    if claim:
        how = fill(PAYMENT_REMINDER_COPY["checkPayment"], coach=o["providerName"])
    elif o["canPayByCard"]:
        how = f"Pay by card here, or pay {o['providerName']} another way."
    else:
        how = f"Please pay {o['providerName']}."
    return {
        "title": fill(PAYMENT_REMINDER_COPY["title"], title=o["sessionTitle"], date=day),
        "body": f"{o['playerName']} · {when} · {format_money(o['amountCents'])}. {how}",
    }


async def _send(db: Db, o: OwedBooking, dedupe_key: str) -> None:
    reminder = _reminder_text(o)
    note: NotificationInput = {
        "userId": o["bookedByUserId"],
        "kind": "payment.reminder",
        "title": reminder["title"],
        "body": reminder["body"],
        "link": booking_path(o["bookingId"]),
        "dedupeKey": dedupe_key,
    }
    await enqueue(db, note)


async def remind_now(db: Db, provider_id: str, booking_id: str, by_user_id: str) -> RemindNow:
    await db.query(repo.REMIND_LOCK, [booking_id, provider_id])
    owed = await get_owed(db, booking_id)
    if owed is None or owed["providerId"] != provider_id:
        exists = await maybe_one(db, repo.REMIND_EXISTS, [booking_id, provider_id])
        if not exists:
            raise fail.not_found("Booking")
        invited = await maybe_one(db, repo.INVITE_REMIND_ROW, [booking_id, provider_id])
        if invited is not None and invited["status"] == "invited":
            return await remind_invite_answer(db, invited, by_user_id)
        if invited is not None and invited["status"] == "expired":
            raise fail.conflict(INVITE_COPY["expiredInvite"], {"reason": "offer_expired", "bookingId": booking_id})
        raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
    blocked = await payment_remind.reminder_blocked_text(db, provider_id, by_user_id, owed["bookedByUserId"])
    if blocked is not None:
        raise fail.forbidden(blocked, {"reason": "blocked"})
    if owed["payMethod"] == "cash" and clock.ms(as_dt(owed["startsAt"])) > clock.ms(clock.business_now()):
        raise fail.conflict(PAYMENT_REMINDER_COPY["notYet"], {"reason": "not_started"})
    if not can_remind(dict(owed)):
        raise already_reminded([owed["payerName"] or owed["playerName"]])
    reminder_id = new_id("prm")
    rows = await db.query(repo.REMIND_INSERT_MANUAL, [reminder_id, booking_id, by_user_id])
    sent_at = rows[0]["sentAt"]
    await _send(db, owed, f"unpaid-manual:{reminder_id}")
    lite: BookingLite = {
        "id": booking_id,
        "providerId": owed["providerId"],
        "playerId": None,
        "playerName": owed["playerName"],
        "bookedByUserId": owed["bookedByUserId"],
    }
    session = {
        "providerId": owed["providerId"],
        "providerName": owed["providerName"],
        "kind": owed["sessionKind"],
        "title": owed["sessionTitle"],
        "startsAt": owed["startsAt"],
        "timezone": owed["timezone"],
    }
    family_name = owed["payerName"] or owed["playerName"]
    suffix = "".join(c for c in reminder_id if c.isascii() and (c.isalnum() or c in "_.-"))[:60] or "manual"
    await post_payment_remind_update(db, lite, session, owed["amountCents"], suffix, family_name)
    await post_dispute_update(db, lite, session, owed["amountCents"], suffix, family_name)
    return {"remindedAt": sent_at, "nextAllowedAt": None}


async def remind_invite_answer(db: Db, invited: Mapping[str, Any], by_user_id: str) -> RemindNow:
    from app.shared.names import first_name

    if invited["sessionStatus"] != "scheduled" or clock.ms(as_dt(invited["startsAt"])) <= clock.ms(clock.business_now()):
        raise fail.conflict("Only pending invites can be reminded.", {"reason": "not_invited"})
    if invited["offerExpiresAt"] is not None and clock.ms(as_dt(invited["offerExpiresAt"])) <= clock.ms(clock.business_now()):
        raise fail.conflict(INVITE_COPY["expiredInvite"], {"reason": "offer_expired", "bookingId": invited["id"]})
    blocked = await payment_remind.reminder_blocked_text(db, invited["providerId"], by_user_id, invited["bookedByUserId"])
    if blocked is not None:
        raise fail.forbidden(blocked, {"reason": "blocked"})
    now = clock.now()
    recent = await maybe_one(db, repo.REMIND_RECENT_MANUAL, [invited["id"], clock.from_ms(clock.ms(now) - MANUAL_GAP_MS)])
    if recent:
        raise fail.conflict(f"You already reminded {first_name(invited['playerName'])} today.", {"reason": "already_reminded"})
    reminder_id = new_id("prm")
    rows = await db.query(repo.REMIND_INSERT_MANUAL, [reminder_id, invited["id"], by_user_id])
    sent_at = rows[0]["sentAt"]
    lite: BookingLite = {
        "id": invited["id"],
        "providerId": invited["providerId"],
        "playerId": None,
        "playerName": invited["playerName"],
        "bookedByUserId": invited["bookedByUserId"],
    }
    session = {
        "providerId": invited["providerId"],
        "providerName": invited["providerName"],
        "kind": invited["sessionKind"],
        "title": invited["title"],
        "startsAt": invited["startsAt"],
        "timezone": invited["timezone"],
    }
    day = format_date_time(as_dt(invited["startsAt"]), invited["timezone"])
    answer_by = invited["offerExpiresAt"] if invited["offerExpiresAt"] is not None else invited["startsAt"]
    suffix = "".join(c for c in reminder_id if c.isascii() and (c.isalnum() or c in "_.-"))[:60] or "manual"
    note: NotificationInput = {
        "userId": invited["bookedByUserId"],
        "kind": "booking.invited",
        "title": invited["title"],
        "body": (
            f"{first_name(invited['providerName'])} is waiting for your answer: {invited['title']}, {day}."
            f" Answer by {format_date_time(as_dt(answer_by), invited['timezone'])}."
        ),
        "link": booking_path(invited["id"]),
        "dedupeKey": f"invite-reminder:{reminder_id}",
    }
    await enqueue(db, note)
    await post_invite_reminder_update(db, lite, session, as_dt(answer_by), suffix, invited["playerName"])
    return {"remindedAt": sent_at, "nextAllowedAt": None}


def reminder_time(ends_at: datetime, time_zone: str, index: int) -> datetime:
    end_date = str(zoned_parts(ends_at, time_zone)["date"])
    return zoned_to_utc(add_days(end_date, REMINDER_DAYS[index]), REMINDER_HOUR, time_zone)


async def enqueue_payment_reminders(db: Db, now: datetime | None = None) -> int:
    if now is None:
        now = clock.now()
    candidates = await db.query(repo.candidates_sql(len(REMINDER_DAYS)), [now])
    sent = 0
    for o in candidates:
        index = -1
        for i in range(len(REMINDER_DAYS)):
            start = reminder_time(o["endsAt"], o["timezone"], i)
            end = reminder_time(o["endsAt"], o["timezone"], i + 1) if i + 1 < len(REMINDER_DAYS) else clock.from_ms(clock.ms(start) + 86_400_000)
            if now >= start and now < end:
                index = i
                break
        if index < 0:
            continue
        step = index + 1
        done = await maybe_one(db, repo.REMIND_STEP_DONE, [o["bookingId"], step])
        if done:
            continue
        if o["sentAt"]:
            continue
        recent_manual = await maybe_one(db, repo.REMIND_RECENT_MANUAL, [o["bookingId"], clock.from_ms(clock.ms(now) - MANUAL_GAP_MS)])
        inserted = await db.query(repo.REMIND_INSERT_AUTO, [new_id("prm"), o["bookingId"], step, bool(recent_manual)])
        if not inserted or recent_manual:
            continue
        await _send(db, o, f"unpaid:{o['bookingId']}:{step}")
        sent += 1
    return sent


async def reconcile_booking_claim(t: Db, booking_id: str, *, by_card: bool | None = None) -> None:
    owed = await get_owed(t, booking_id)

    async def coach_notice(claim: SentClaim) -> None:
        coach = await maybe_one(t, repo.COACH_OF_BOOKING, [booking_id])
        assert coach is not None
        texts = paid_by_card_too_text(coach["playerName"], claim)
        notice: NotificationInput = {
            "userId": coach["userId"],
            "kind": "payment.claim_cleared",
            "title": texts["title"],
            "body": texts["body"],
            "link": f"/sessions/{coach['sessionId']}",
            "dedupeKey": f"payment.claim_cleared:{booking_id}:{clock.ms(claim['at'])}",
        }
        await enqueue(t, notice)

    await clear_claim_if_settled(t, "bookings", booking_id, owed["amountCents"] if owed else 0, coach_notice if by_card else None)
