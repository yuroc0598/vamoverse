from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.bookings.repo import prepaid as repo
from app.domains.packages.service.packages import credit_balance, lock_usable_credit, spend_credit

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking
    from app.domains.packages.types import CreditTarget
    from app.domains.schedule.types import SessionView


def _prepaid_target(session: SessionView) -> CreditTarget | None:
    if session["kind"] == "private" and session["capacity"] != 1:
        return None
    if session["kind"] != "private" and session["kind"] != "hitting":
        return {"kind": session["kind"], "durationMinutes": None}
    minutes = (clock.ms(session["endsAt"]) - clock.ms(session["startsAt"])) / 60_000
    return {"kind": session["kind"], "durationMinutes": int(minutes)} if minutes.is_integer() else None


def require_prepaid_choice(session: SessionView, method: str | None, single: bool) -> CreditTarget:
    if method:
        raise fail.bad_request("Choose either a prepaid lesson or another way to pay.", {"reason": "prepaid_with_method"})
    target = _prepaid_target(session)
    if not single or not session["acceptsCredits"] or session["priceCents"] <= 0 or not target:
        raise fail.bad_request("Prepaid can only be used for one eligible lesson.", {"reason": "prepaid_not_eligible"})
    return target


async def prepaid_balance(db: Db, user_id: str, session: SessionView) -> int:
    target = _prepaid_target(session)
    if session["acceptsCredits"] and session["priceCents"] > 0 and target:
        return await credit_balance(db, user_id, session["providerId"], target)
    return 0


async def take_prepaid_lesson(t: Db, user_id: str, session: SessionView) -> str:
    target = require_prepaid_choice(session, None, True)
    credit = await lock_usable_credit(t, user_id, session["providerId"], target)
    if not credit:
        raise fail.conflict("No eligible prepaid lessons left. Choose another way to pay.", {"reason": "prepaid_unavailable"})
    await spend_credit(t, credit)
    return credit


def can_use_prepaid_for_booking(booking: Booking, session: SessionView) -> bool:
    return (
        booking.get("orderId") is None
        and booking["priceCents"] > 0
        and booking["paymentStatus"] == "due"
        and (booking["status"] == "confirmed" or booking["status"] == "attended")
        and session["status"] == "scheduled"
        and session["acceptsCredits"]
        and _prepaid_target(session) is not None
    )


async def prepaid_payment_block(db: Db, booking_id: str) -> Literal["claim_pending", "card_checkout_pending", "payment_in_progress"] | None:
    state = await maybe_one(db, repo.PAYMENT_BLOCK, [booking_id])
    if state and state["claimed"]:
        return "claim_pending"
    if state and state["checkout"]:
        return "card_checkout_pending"
    if state and (state["paid"] or state["partial"]):
        return "payment_in_progress"
    return None
