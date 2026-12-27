from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import TYPE_CHECKING, Any, cast

from app.core import clock
from app.core.db import Db, maybe_one
from app.domains.bookings.repo import move_requests as repo
from app.domains.bookings.service.booking_rule import booking_rule
from app.domains.payments.service import core as pay_core
from app.domains.payments.service.direct import claim_for, sent_claim_of
from app.domains.payments.service.orders import fee_shares, money_back_for_spots, quote_spot_refund
from app.shared.fees import card_fee_now, processing_fee_cents

if TYPE_CHECKING:
    from app.domains.bookings.service.move_loader import CardLoader
    from app.domains.bookings.types import MoveDateChange, MoveIfAccepts, MoveIfMoves
    from app.domains.payments.service.orders import MoneyBack
    from app.domains.schedule.types import SessionView
    from app.domains.settlement.types import Effects


def _fee_of(booking: Mapping[str, Any]) -> int:
    share = booking.get("feeShareCents")
    if share is not None:
        return share
    return processing_fee_cents(booking["priceCents"])


async def _card_back(t: Db, booking: Mapping[str, Any], loader: CardLoader | None = None) -> MoneyBack:
    order_id = booking.get("orderId")
    if not order_id:
        return money_back_for_spots([{"priceCents": booking["priceCents"], "cardFeeCents": _fee_of(booking), "way": "card", "method": None, "lessons": 0}])
    spots = loader.spots.get(order_id, []) if loader is not None else await t.query(repo.ORDER_SPOTS, [order_id])
    prices = [s["priceCents"] for s in spots]
    fees = [s["feeShareCents"] if s["feeShareCents"] is not None else 0 for s in spots]
    if any(s["feeShareCents"] is None for s in spots):
        fees = fee_shares(prices)
    at = next((i for i, s in enumerate(spots) if s["id"] == booking["id"]), 0)
    paid = sum(price + fee for price, fee in zip(prices, fees, strict=True))
    quoted = quote_spot_refund(prices, fees, paid, [at])
    mine = quoted["perSpot"][at]
    return money_back_for_spots([{"priceCents": mine["priceCents"], "cardFeeCents": mine["feeCents"], "way": "card", "method": None, "lessons": 0}])


async def back_for_booking(t: Db, booking: Mapping[str, Any], loader: CardLoader | None = None) -> MoneyBack:
    status = booking["paymentStatus"]
    if status == "paid":
        return await _card_back(t, booking, loader)
    if status == "credit":
        return money_back_for_spots([{"priceCents": 0, "cardFeeCents": 0, "way": "prepaid", "method": None, "lessons": 1}])
    rows = loader.claims.get(booking["id"]) if loader is not None else await claim_for(t, "bookings", booking["id"])
    claim = sent_claim_of(cast(Any, rows)) if rows else None
    if claim:
        method = claim["method"]
        return money_back_for_spots(
            [
                {
                    "priceCents": claim["amountCents"],
                    "cardFeeCents": 0,
                    "way": "if_arrived",
                    "method": method if method in ("venmo", "zelle", "cash") else "cash",
                    "lessons": 0,
                }
            ]
        )
    if status == "paid_external":
        method = booking.get("payMethod")
        way = method if method in ("venmo", "zelle", "cash") else "cash"
        return money_back_for_spots([{"priceCents": booking["priceCents"], "cardFeeCents": 0, "way": "coach_sends", "method": way, "lessons": 0}])
    if status in ("due", "charging", "failed"):
        if (booking.get("payMethod") or "card") == "card":
            return money_back_for_spots([{"priceCents": booking["priceCents"], "cardFeeCents": 0, "way": "not_charged", "method": None, "lessons": 0}])
        method = booking.get("payMethod")
        return money_back_for_spots(
            [
                {
                    "priceCents": booking["priceCents"],
                    "cardFeeCents": 0,
                    "way": "off_bill",
                    "method": method if method in ("venmo", "zelle", "cash") else None,
                    "lessons": 0,
                }
            ]
        )
    return money_back_for_spots([{"priceCents": 0, "cardFeeCents": 0, "way": "nothing", "method": None, "lessons": 0}])


def _owed_by_card(booking: Mapping[str, Any]) -> bool:
    return booking.get("status") == "confirmed" and booking.get("payMethod") == "card" and booking.get("paymentStatus") in ("due", "charging", "failed")


def _planned_charge(booking: Mapping[str, Any]) -> bool:
    return _owed_by_card(booking) and booking.get("paymentStatus") == "due" and booking.get("cardTiming") == "day_before"


async def if_moves_for(t: Db, booking: Mapping[str, Any], session: SessionView, new_starts_at: datetime, loader: CardLoader | None = None) -> MoveIfMoves:
    if loader is not None:
        rule = loader.rules[booking["id"]]
    else:
        rule = await booking_rule(t, booking["id"])
    free_until = clock.from_ms(clock.ms(new_starts_at) - rule["cancelWindowHours"] * 3_600_000)
    scheduled = loader.charges.get(booking["id"]) if loader is not None else await maybe_one(t, repo.SCHEDULED_CHARGE, [booking["id"]])
    if scheduled is None and not _planned_charge(booking):
        return {"freeCancelUntil": free_until, "chargeAt": None, "chargedAtOnce": False}
    if clock.past_cutoff(clock.ms(clock.business_now()), clock.ms(free_until)):
        return {"freeCancelUntil": free_until, "chargeAt": None, "chargedAtOnce": True}
    return {"freeCancelUntil": free_until, "chargeAt": free_until, "chargedAtOnce": False}


_WEEKDAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def _accept_when(at: datetime, timezone: str, long: bool, today: datetime) -> str:
    from zoneinfo import ZoneInfo

    zoned = at.astimezone(ZoneInfo(timezone))
    clock = f"{zoned.hour % 12 or 12}{'' if zoned.minute == 0 else f':{zoned.minute:02d}'} {'AM' if zoned.hour < 12 else 'PM'}"
    day = _WEEKDAYS[zoned.weekday()]
    ahead = (zoned.date() - today.astimezone(ZoneInfo(timezone)).date()).days
    if not long and ahead <= 6:
        return f"{day} {clock}"
    return f"{day}, {_MONTHS[zoned.month - 1]} {zoned.day} at {clock}"


async def _card_total(t: Db, booking: Mapping[str, Any], session: SessionView, loader: CardLoader | None) -> int:
    together = [booking]
    if booking.get("orderId"):
        rows = loader.bookings.get(session["id"], []) if loader is not None else await t.query(repo.BOOKINGS_BY_SESSIONS, [[session["id"]]])
        together = [r for r in rows if r["orderId"] == booking["orderId"] and _owed_by_card(r)] or together
    return sum(r["priceCents"] + card_fee_now(r["priceCents"], {"priceCents": r["priceCents"], "feeShareCents": r.get("feeShareCents")}) for r in together)


async def if_accepts_for(
    t: Db,
    booking: Mapping[str, Any],
    session: SessionView,
    terms: MoveIfMoves,
    changes: list[MoveDateChange],
    kind: str,
    loader: CardLoader | None = None,
) -> MoveIfAccepts | None:
    from app.shared.format_money import format_money

    if "time" not in changes:
        return None
    if loader is not None:
        rule = loader.rules[booking["id"]]
    else:
        rule = await booking_rule(t, booking["id"])
    prefix = "If the class moves:" if kind == "class" else "If you accept:"
    now = clock.business_now()
    over = clock.ms(terms["freeCancelUntil"]) <= clock.ms(now)
    if not over:
        short_core = f"free to cancel until {_accept_when(terms['freeCancelUntil'], session['timezone'], False, now)}."
        long_core = f"free to cancel until {_accept_when(terms['freeCancelUntil'], session['timezone'], True, now)}."
    elif (rule["lateCancelFeePct"] or 0) > 0:
        short_core = long_core = "too late to cancel for free."
    else:
        short_core = long_core = "free to cancel until it starts."
    tail = ""
    if terms["chargeAt"] is not None or terms["chargedAtOnce"]:
        total = await _card_total(t, booking, session, loader)
        when = "right away" if terms["chargedAtOnce"] else ("after the lesson" if booking.get("cardTiming") == "after_session" else "then")
        tail = f" {format_money(total)} is charged to your card {when}."
    return {"short": f"{prefix} {short_core}{tail}", "long": f"{prefix} {long_core}{tail}"}


async def move_charge_for(t: Db, booking: Mapping[str, Any], session: SessionView, new_starts_at: datetime, effects: Effects) -> None:
    terms = await if_moves_for(t, booking, session, new_starts_at)
    if terms["chargeAt"] is not None:
        await pay_core.move_scheduled_charge(t, booking_id=booking["id"], new_charge_at=terms["chargeAt"])
    elif terms["chargedAtOnce"]:
        row = await maybe_one(t, repo.SCHEDULED_CHARGE, [booking["id"]])
        if row is not None:
            await pay_core.move_scheduled_charge(t, booking_id=booking["id"], new_charge_at=clock.business_now())
            effects["charges"].append(row["id"])
        else:
            effects.setdefault("dayBeforeBookingIds", []).append(booking["id"])
