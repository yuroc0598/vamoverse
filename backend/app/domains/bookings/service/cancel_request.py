from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import text
from app.core.db import Db, maybe_one
from app.domains.bookings.repo import commands as commands_repo
from app.domains.bookings.service import records
from app.domains.bookings.service.access import with_effects
from app.domains.bookings.service.cancelling import cancel_booking, cancel_family_series
from app.domains.bookings.service.invite_texts import series_booking_ids
from app.domains.bookings.service.queries import booking_access
from app.shared import format
from app.shared.fees import processing_fee_cents
from app.shared.wording import CANCEL_RULE_COPY, REMOVE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.schemas import Cancellation
    from app.domains.bookings.types import Cancelled, CancelOutcome


async def cancel(db: Db, actor: Actor, booking_id: str, wish: Cancellation, link: str | None) -> Cancelled:
    target = await records.require_booking(db, booking_id)
    access = await booking_access(db, actor, target, link)
    if wish.all_in_series and access != "provider":
        ids = await series_booking_ids(db, target)
        all_ids = ids if booking_id in ids else [booking_id, *ids]
        return await with_effects(db, lambda t: _cancel_series_result(t, all_ids, booking_id))
    payer_rows = await maybe_one(db, commands_repo.PAYER_NAME, [target.get("bookedByUserId")])
    payer = (payer_rows or {}).get("name") or target.get("playerName", "")

    async def run(t: Db) -> CancelOutcome:
        outcome = await cancel_booking(t, booking_id, by_provider=access == "provider", waive_fee=access == "provider" and wish.waive_fee)
        booking = outcome["booking"]
        terms = outcome["terms"]
        if access == "provider" and target.get("status") == "invited":
            return {"result": {"booking": booking, "summary": terms.get("summary"), "message": "Invite cancelled."}, "effects": outcome.get("effects")}
        back = terms.get("outsideBackCents", 0) + terms.get("claimBackCents", 0)
        how = "in cash" if booking.get("payMethod") == "cash" else "by Zelle" if booking.get("payMethod") == "zelle" else "by Venmo"
        if access != "provider":
            message = CANCEL_RULE_COPY["nothingCharged"] if terms.get("summary", "").endswith(CANCEL_RULE_COPY["nothingDue"]) else terms.get("summary")
        elif back > 0:
            message = text.fill(
                REMOVE_COPY["sendBack"],
                name=booking.get("playerName", ""),
                payer=(text.split_words(text.trim(payer)) or [payer])[0],
                amount=format.format_money(back),
                how=how,
            )
        elif terms["refundCents"] > 0:
            fee_share = booking.get("feeShareCents")
            message = text.fill(
                REMOVE_COPY["cardBack"],
                name=booking.get("playerName", ""),
                amount=format.format_money(terms["refundCents"] + (fee_share if fee_share is not None else processing_fee_cents(booking.get("priceCents", 0)))),
            )
        else:
            message = text.fill(REMOVE_COPY["told"], name=booking.get("playerName", ""), payer=payer)
        return {"result": {"booking": booking, "summary": terms["summary"], "message": message}, "effects": outcome["effects"]}

    return await with_effects(db, run)


async def _cancel_series_result(t: Db, all_ids: list[str], primary_id: str) -> CancelOutcome:
    done = await cancel_family_series(t, all_ids, primary_id)
    return {"result": {"booking": done["booking"], "summary": done["summary"], "message": done["summary"]}, "effects": done["effects"]}
