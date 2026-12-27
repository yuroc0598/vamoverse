from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import maybe_one
from app.domains.payments.repo import core as core_repo
from app.domains.payments.service.blocked_pay import blocked_payment_text
from app.domains.payments.service.core import expire_checkouts, save_card
from app.domains.payments.service.processor import get_processor
from app.domains.payments.service.quote_core import build_money_quote
from app.domains.settlement.repo import settlement as repo

if TYPE_CHECKING:
    from app.core.db import Db
    from app.domains.payments.types import Card, Payment
    from app.domains.settlement.service.settlement import CurrentQuoteFor


async def _blocked_new_target_text(t: Db, payments: list[Payment]) -> str | None:
    for payment in payments:
        new = False
        if payment["bookingId"]:
            row = await maybe_one(t, repo.BLOCK_BOOKING_STATUS, [payment["bookingId"]])
            new = bool(row) and row["status"] in ("held", "offered", "invited")
        elif payment["registrationId"]:
            row = await maybe_one(t, repo.BLOCK_REGISTRATION_STATUS, [payment["registrationId"]])
            new = bool(row) and row["status"] in ("held", "offered")
        elif payment["packagePurchaseId"]:
            row = await maybe_one(t, repo.BLOCK_PURCHASE_STATUS, [payment["packagePurchaseId"]])
            new = bool(row) and row["status"] == "pending"
        if new:
            text = await blocked_payment_text(t, payment["providerId"], payment["payerUserId"])
            if text is not None:
                return text
    return None


async def still_open(t: Db, payments: list[Payment], card: Card | None) -> list[Payment]:
    rows = [p for p in payments if p["status"] in ("pending", "canceled")]
    live = [p for p in rows if p["purpose"] != "card_setup" or p["status"] == "pending"]
    if rows and not live and card:
        await save_card(t, rows[0]["payerUserId"], card)
    return live


async def refuse_blocked_checkout(
    t: Db, payments: list[Payment], payment_intent_id: str | None, current_quote_for: CurrentQuoteFor | None, lead_id: str
) -> bool:
    blocked_text = await _blocked_new_target_text(t, payments)
    if blocked_text is None:
        return False
    if payment_intent_id:
        await (await get_processor()).release_payment(payment_intent_id, lead_id)
    sessions = [s for p in payments if (s := p.get("checkoutSessionId"))]
    if sessions:
        await expire_checkouts(sessions)
    live = await current_quote_for(t, lead_id) if current_quote_for else None
    outcome = {"ok": False, "reason": "blocked", "blockedText": blocked_text, "current": build_money_quote(live) if live else None}
    await t.query(core_repo.QUOTE_RELEASE, [[p["id"] for p in payments], outcome])
    return True
