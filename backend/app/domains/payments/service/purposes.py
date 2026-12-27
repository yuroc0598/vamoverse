from __future__ import annotations

from typing import Any, TypedDict, cast

from app.core.db import Db, maybe_one
from app.core.ids import new_id
from app.domains.payments.repo import purposes as repo
from app.shared.time_base import zoned_parts


class PurposeChild(TypedDict):
    playerId: str | None


class PurposeSession(TypedDict):
    id: str
    day: str
    startsAt: str
    children: list[PurposeChild]
    amountCents: int
    place: str | None


class PaymentPurpose(TypedDict):
    sessions: list[PurposeSession]


def _day_shares(price_cents: int, count: int) -> list[int]:
    if count <= 0:
        return []
    each = price_cents // count
    shares = [each for _ in range(count)]
    shares[-1] += price_cents - sum(shares)
    return shares


async def _order_event_purpose(t: Db, order_id: str) -> PaymentPurpose:
    regs = await t.query(repo.ORDER_REGS, [order_id])
    day_ids: list[str] = []
    for reg in regs:
        for day_id in reg["dayIds"] or []:
            if day_id not in day_ids:
                day_ids.append(day_id)
    days = await t.query(repo.DAYS_BY_IDS, [day_ids]) if day_ids else []
    by_day: dict[str, dict[str, Any]] = {}
    for day in days:
        by_day[day["id"]] = {"day": day, "children": [], "amount": 0}
    for reg in regs:
        ids = [day_id for day_id in (reg["dayIds"] or []) if day_id in by_day]
        shares = _day_shares(max(reg["priceCents"], 0), len(ids))
        for i, day_id in enumerate(ids):
            entry = by_day[day_id]
            if reg["playerId"] not in [c["playerId"] for c in entry["children"]]:
                entry["children"].append({"playerId": reg["playerId"]})
            entry["amount"] += shares[i]
    sessions: list[PurposeSession] = []
    for day in days:
        entry = by_day[day["id"]]
        sessions.append(
            {
                "id": day["id"],
                "day": day["day"],
                "startsAt": day["startsAt"].isoformat(),
                "children": entry["children"],
                "amountCents": entry["amount"],
                "place": day.get("place"),
            }
        )
    return {"sessions": sessions}


async def _order_booking_purpose(t: Db, order_id: str) -> PaymentPurpose:
    bookings = await t.query(repo.ORDER_BOOKINGS, [order_id])
    sessions: list[PurposeSession] = []
    for booking in bookings:
        session = await maybe_one(t, repo.SESSION_ONE, [booking["sessionId"]])
        if session is None:
            continue
        sessions.append(
            {
                "id": session["id"],
                "day": str(zoned_parts(session["startsAt"], session["timezone"])["date"]),
                "startsAt": session["startsAt"].isoformat(),
                "children": [{"playerId": booking["playerId"]}],
                "amountCents": max(booking["priceCents"], 0),
                "place": None,
            }
        )
    return {"sessions": sessions}


async def _booking_purpose(t: Db, booking_id: str) -> PaymentPurpose:
    booking = await maybe_one(t, repo.BOOKING_ONE, [booking_id])
    if booking is None:
        return {"sessions": []}
    session = await maybe_one(t, repo.SESSION_ONE, [booking["sessionId"]])
    if session is None:
        return {"sessions": []}
    return {
        "sessions": [
            {
                "id": session["id"],
                "day": str(zoned_parts(session["startsAt"], session["timezone"])["date"]),
                "startsAt": session["startsAt"].isoformat(),
                "children": [{"playerId": booking["playerId"]}],
                "amountCents": max(booking["priceCents"], 0),
                "place": None,
            }
        ]
    }


async def _reg_purpose(t: Db, registration_id: str) -> PaymentPurpose:
    reg = await maybe_one(t, repo.REG_ONE, [registration_id])
    if reg is None:
        return {"sessions": []}
    days = await t.query(repo.DAYS_BY_IDS, [reg["dayIds"] or []]) if reg["dayIds"] else []
    shares = _day_shares(max(reg["priceCents"], 0), len(days))
    sessions: list[PurposeSession] = []
    for i, day in enumerate(days):
        sessions.append(
            {
                "id": day["id"],
                "day": day["day"],
                "startsAt": day["startsAt"].isoformat(),
                "children": [{"playerId": reg["playerId"]}],
                "amountCents": shares[i],
                "place": day.get("place"),
            }
        )
    return {"sessions": sessions}


async def freeze_payment_purpose(
    t: Db, *, order_id: str | None = None, booking_id: str | None = None, registration_id: str | None = None, payment_id: str | None = None
) -> bool:
    purpose: PaymentPurpose
    target_order = order_id
    target_booking = booking_id
    target_reg = registration_id
    if payment_id:
        payment = await maybe_one(t, repo.PAYMENT_TARGET, [payment_id])
        if payment is None:
            return False
        target_order = target_order or payment["orderId"]
        target_booking = target_booking or payment["bookingId"]
        target_reg = target_reg or payment["registrationId"]
        if payment["registrationId"]:
            purpose = await _reg_purpose(t, payment["registrationId"])
        elif payment["bookingId"]:
            purpose = await _booking_purpose(t, payment["bookingId"])
        elif payment["orderId"]:
            order_regs = await t.query(repo.ORDER_REGS, [payment["orderId"]])
            if order_regs:
                purpose = await _order_event_purpose(t, payment["orderId"])
            else:
                purpose = await _order_booking_purpose(t, payment["orderId"])
        else:
            purpose = {"sessions": []}
    elif order_id:
        regs = await t.query(repo.ORDER_REGS, [order_id])
        if regs:
            purpose = await _order_event_purpose(t, order_id)
        else:
            purpose = await _order_booking_purpose(t, order_id)
    elif booking_id:
        purpose = await _booking_purpose(t, booking_id)
    elif registration_id:
        purpose = await _reg_purpose(t, registration_id)
    else:
        return False
    rows = await t.query(repo.FREEZE_INSERT, [new_id("pur"), target_order, target_booking, target_reg, payment_id, purpose])
    return len(rows) > 0


async def get_payment_purpose(
    db: Db, *, order_id: str | None = None, booking_id: str | None = None, registration_id: str | None = None, payment_id: str | None = None
) -> PaymentPurpose | None:
    row = None
    if payment_id:
        row = await maybe_one(db, repo.GET_PAYMENT, [payment_id])
    elif order_id:
        row = await maybe_one(db, repo.GET_ORDER_REPORT, [order_id])
    elif booking_id:
        row = await maybe_one(db, repo.GET_BOOKING_REPORT, [booking_id])
    elif registration_id:
        row = await maybe_one(db, repo.GET_REG_REPORT, [registration_id])
    if row is None:
        return None
    found: Any = row["purpose"]
    return cast(PaymentPurpose | None, found if isinstance(found, dict) else None)
