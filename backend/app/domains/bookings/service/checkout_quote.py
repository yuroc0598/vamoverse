from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import clock
from app.domains.bookings.repo import checkout_quote as repo
from app.domains.bookings.repo.status import OPEN_STATUSES, PAY_LATER_STATUSES
from app.domains.bookings.service import records
from app.domains.bookings.service.booking_rule import booking_rule
from app.domains.bookings.service.cancel_quote import _cutoff_ms, _spot_money, _together_back
from app.domains.bookings.service.repeat_card import repeat_card_bookings
from app.domains.payments.service.quote_core import MoneyQuoteInputs, checkout_group
from app.domains.schedule.service import sessions as sched_sessions

if TYPE_CHECKING:
    from app.core.db import Db
    from app.domains.bookings.types import Booking
    from app.domains.payments.service.orders import BackLineInput
    from app.domains.payments.types import Payment
    from app.domains.schedule.types import SessionView


async def _spots(t: Db, group: list[Payment], order_id: str | None) -> list[Booking]:
    seen: dict[str, Booking] = {}
    for payment in group:
        booking_id = payment.get("bookingId")
        if booking_id:
            seen[booking_id] = await records.require_booking(t, booking_id)
    if order_id:
        for row in await t.query(repo.ORDER_BOOKING_IDS, [order_id]):
            if row["id"] not in seen:
                seen[row["id"]] = await records.require_booking(t, row["id"])
    lead_booking = next((p.get("bookingId") for p in group if p.get("bookingId")), None)
    if lead_booking:
        for row in await repeat_card_bookings(t, lead_booking):
            if row["id"] not in seen:
                seen[row["id"]] = await records.require_booking(t, row["id"])
    paid = {p.get("bookingId"): p.get("amountCents", 0) for p in group if p.get("bookingId")}
    return sorted(seen.values(), key=lambda b: (-paid.get(b["id"], 0), b["id"]))


def _payable(booking: Booking) -> bool:
    return booking["status"] in OPEN_STATUSES or (booking["status"] in PAY_LATER_STATUSES and booking["paymentStatus"] in ("due", "failed"))


def _pay_now_back(booking: Booking, session: SessionView, now: int) -> int | None:
    if booking["paymentStatus"] not in ("due", "charging", "failed"):
        return None
    if booking.get("movedByCoach") or session["lateCancelFeePct"] <= 0:
        return None
    if not clock.past_cutoff(now, _cutoff_ms(session)):
        return None
    if clock.ms(records.as_dt(session["startsAt"])) <= now:
        return 0
    return booking["priceCents"] - records.pct(booking["priceCents"], session["lateCancelFeePct"])


async def build_checkout_quote_inputs(t: Db, lead_payment_id: str) -> MoneyQuoteInputs | None:
    found = await checkout_group(t, lead_payment_id)
    if found is None:
        return None
    group, order_id = found
    paying = {p.get("bookingId") for p in group}
    bookings = [b for b in await _spots(t, group, order_id) if b["id"] in paying or _payable(b)]
    if not bookings or not all(_payable(b) for b in bookings):
        return None
    now = clock.ms(clock.business_now())
    sessions: dict[str, SessionView] = {}
    terms: list[str] = []
    deadlines: list[int] = []
    members: list[dict[str, Any]] = []
    paired: list[tuple[str, BackLineInput]] = []
    for booking in bookings:
        if booking["sessionId"] not in sessions:
            sessions[booking["sessionId"]] = await sched_sessions.require_session(t, booking["sessionId"])
        session = sessions[booking["sessionId"]]
        rule = await booking_rule(t, booking["id"])
        frozen: SessionView = {**session, "lateCancelFeePct": rule["lateCancelFeePct"], "cancelWindowHours": rule["cancelWindowHours"]}
        if booking["status"] in OPEN_STATUSES:
            money, line = await _spot_money(t, booking, frozen, now)
            pay_now = _pay_now_back(booking, frozen, now)
            if pay_now is not None:
                cut: BackLineInput = {"priceCents": pay_now, "cardFeeCents": 0, "way": line["way"], "method": line["method"], "lessons": 0}
                line = cut
            paired.append((booking["id"], line))
            if money["freeUntil"]:
                deadlines.append(clock.ms(money["freeUntil"]))
            back_total = pay_now if pay_now is not None else money["back"]["totalCents"]
            free_iso = money["freeUntil"].isoformat() if money["freeUntil"] else ""
        else:
            back_total = 0
            free_iso = ""
        terms.append(
            f"{booking['id']}:{booking['status']}:{booking['paymentStatus']}:{booking['priceCents']}:"
            f"{rule['cancelWindowHours']}:{rule['lateCancelFeePct']}:{free_iso}:{back_total}"
        )
        members.append(
            {
                "id": booking["id"],
                "player": booking.get("playerName"),
                "price": booking["priceCents"],
                "back": back_total,
                "freeUntil": free_iso or None,
                "windowHours": rule["cancelWindowHours"],
                "feePct": rule["lateCancelFeePct"],
                "status": booking["status"],
            }
        )
    cards = [(bid, line) for bid, line in paired if line["way"] == "card"]
    rest = [line for _, line in paired if line["way"] != "card"]
    combined = await _together_back(t, cards, rest, order_id, [b["id"] for b in bookings])
    return {
        "totalCents": sum(p["amountCents"] + p["processingFeeCents"] for p in group),
        "refundCents": combined["totalCents"],
        "terms": ";".join(terms),
        "deadlineMs": min(deadlines) if deadlines else None,
        "detail": {"kind": "booking", "members": members},
    }


async def current_quote_for(t: Db, lead_payment_id: str) -> MoneyQuoteInputs | None:
    return await build_checkout_quote_inputs(t, lead_payment_id)
