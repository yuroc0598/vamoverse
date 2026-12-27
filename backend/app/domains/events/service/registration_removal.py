from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.events.repo import withdrawals as repo
from app.domains.events.service import day_asks as day_asks_svc
from app.domains.events.service import whole_fee as whole_fee_svc
from app.domains.events.service.refunds import close_with_refund
from app.domains.events.service.registration_records import get_registration, lock_registration, no_effects, notify_booker
from app.domains.events.service.waitlist import promote_event_waitlist
from app.domains.events.types import RegistrationClosing
from app.shared.format import format_money, refund_result_text

if TYPE_CHECKING:
    from app.domains.events.types import Refund, RemovedOutcome


async def remove_registration(t: Db, registration_id: str, refund: Refund, by_user_id: str) -> RemovedOutcome:
    locked = await lock_registration(t, registration_id)
    event, reg = locked["event"], locked["reg"]
    if reg["status"] not in ("held", "confirmed", "waitlisted", "offered", "withdrawn", "invited"):
        raise fail.conflict("This sign-up is already closed.", {"reason": "already_closed"})
    effects = no_effects()
    await day_asks_svc.settle_asks(t, effects, event["id"], reg["dayIds"])
    closing = RegistrationClosing(event, reg, by_user_id)
    closed = await close_with_refund(t, closing, refund, f"{reg['playerName']} was removed.", f"{registration_id}:removed", effects, "Removed")
    if refund == "full":
        await whole_fee_svc.record_coach_whole_close(t, event, reg, registration_id, closed)
    money = (
        f"{format_money(closed['refundedCents'])} is on its way back to you.{closed['askBack']}"
        if closed["refundedCents"]
        else (text.trim(closed["askBack"]) if closed["askBack"] else "No refund.")
    )
    await notify_booker(t, reg, "event.removed", f"{reg['playerName']} was removed from {event['title']}", money, f"event.removed:{registration_id}")
    if reg["status"] in ("held", "confirmed", "offered", "invited"):
        await promote_event_waitlist(t, event)
    payer_row = await maybe_one(t, repo.REMOVE_PAYER, [reg["bookedByUserId"]])
    payer = payer_row["name"] if payer_row and payer_row["name"] is not None else reg["playerName"]
    message = refund_result_text(
        {
            "name": reg["playerName"],
            "cardBackCents": closed["refundedCents"],
            "baseCents": closed["baseCents"],
            "directBackCents": closed["directBackCents"],
            "payer": payer,
            "method": reg["payMethod"],
        }
    )
    return {"reg": await get_registration(t, registration_id), "refundedCents": closed["refundedCents"], "message": message, "effects": effects}
